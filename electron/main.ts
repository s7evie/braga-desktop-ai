import {
  app,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  session,
  shell,
  Tray,
} from 'electron';
import crypto from 'node:crypto';
import {
  describeToolAction,
  fetchLmStudioModels,
  matchConfirmationIntent,
  matchWakeWord,
  processAssistantQuery,
  resolveWebWindowReuse,
  shouldCaptureScreenForQuery,
} from '../src/services/aiOrchestrator';
import type {
  ArrangeMode,
  AskAssistantRequest,
  AskAssistantResponse,
  AssistantConfig,
  ConversationTurn,
  InsightPayload,
  PendingActionProposal,
  SingleWindowAction,
  ToolActionInstruction,
  VoiceProfile,
} from '../src/types/assistant';
import { loadConfig, saveConfig } from './configStore';
import {
  appendTranscriptEntry,
  appendUatEvent,
  clearTranscriptHistory,
  getHistoryFilePath,
  loadTranscriptHistory,
} from './historyStore';
import {
  startWhisperServer,
  stopWhisperServer,
  transcribeWithWhisper,
} from './localStt';
import { synthesizeWithPiper } from './localTts';
import { capturePrimaryScreen } from './screenCapture';
import { executeSafeSystemCommand, isSafeHttpUrl } from './systemControl';
import { collectSystemTelemetry } from './systemTelemetry';
import {
  DESKTOP_CHROME_UA,
  resolveSingleImageUrl,
  resolveWorkingWebUrl,
  verifyOrResolveWebUrl,
} from './webResolver';
import { WindowManager } from './windowManager';

const WHISPER_SILENCE_HALLUCINATION_RE =
  /^(?:thank\s+you(?:\s+very\s+much)?|thanks(?:\s+for\s+watching|\s+a\s+lot)?|you|bye|goodbye|see\s+you|okay|ok|uh|um|hmm|ah|oh|subtitles?\s+by.*|amara\.org|mbc\s+news)[.!?,\s]*$/i;

let windowManager: WindowManager | null = null;
let tray: Tray | null = null;
let registeredShortcut: string | null = null;
let conversationHistory: ConversationTurn[] = [];
let pendingProposal: PendingActionProposal | null = null;

function createProceduralTrayIcon(): Electron.NativeImage {
  // Generate a crisp 16x16 RGBA black-and-crimson Braga core reticle icon
  const size = 16;
  const buf = Buffer.alloc(size * size * 4, 0);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x - 7.5;
      const dy = y - 7.5;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const idx = (y * size + x) * 4;

      if (dist <= 7.2) {
        const isCrimsonRingOrCore =
          (dist >= 5.2 && dist <= 6.8) || dist <= 2.3;
        if (isCrimsonRingOrCore) {
          buf[idx] = 235;     // R (Crimson)
          buf[idx + 1] = 28;  // G
          buf[idx + 2] = 46;  // B
          buf[idx + 3] = 255; // A
        } else {
          buf[idx] = 8;       // Jet Black
          buf[idx + 1] = 8;
          buf[idx + 2] = 11;
          buf[idx + 3] = 255;
        }
      }
    }
  }

  return nativeImage.createFromBitmap(buf, { width: size, height: size });
}

function bindGlobalShortcut(accelerator: string): void {
  if (registeredShortcut) {
    try {
      globalShortcut.unregister(registeredShortcut);
    } catch {
      // Ignore invalid previous accelerator
    }
    registeredShortcut = null;
  }

  const trimmed = accelerator?.trim();
  if (!trimmed) return;

  try {
    const ok = globalShortcut.register(trimmed, () => {
      if (!windowManager) return;
      const cfg = loadConfig();
      const hub = windowManager.createOrFocusHub(cfg.alwaysOnTopHub);
      hub.webContents.send('hub:hotkey-triggered');
    });
    if (ok) {
      registeredShortcut = trimmed;
    }
  } catch (err) {
    console.warn(`Could not register global shortcut "${trimmed}":`, err);
  }
}

function setupTray(): void {
  try {
    tray = new Tray(createProceduralTrayIcon());
    tray.setToolTip('BRAGA — Desktop Voice AI');

    const rebuildMenu = () => {
      const cfg = loadConfig();
      const menu = Menu.buildFromTemplate([
        {
          label: `Summon Braga HUD (${cfg.globalShortcut || 'Alt+Space'})`,
          click: () => {
            windowManager?.createOrFocusHub(cfg.alwaysOnTopHub);
          },
        },
        {
          label: 'Activate Voice Uplink',
          click: () => {
            const hub = windowManager?.createOrFocusHub(cfg.alwaysOnTopHub);
            hub?.webContents.send('hub:hotkey-triggered');
          },
        },
        { type: 'separator' },
        {
          label: 'Tile Insight Windows',
          click: () => {
            windowManager?.arrangeWindows('tile');
          },
        },
        {
          label: 'Purge All Insight Windows',
          click: () => {
            windowManager?.arrangeWindows('closeAll');
          },
        },
        { type: 'separator' },
        {
          label: 'Shut Down Braga',
          click: () => {
            windowManager?.setQuitting(true);
            app.quit();
          },
        },
      ]);
      tray?.setContextMenu(menu);
    };

    rebuildMenu();
    tray.on('click', () => {
      const cfg = loadConfig();
      windowManager?.createOrFocusHub(cfg.alwaysOnTopHub);
    });
  } catch (err) {
    console.warn('System tray unavailable in current environment:', err);
  }
}

function pushHistoryTurn(role: 'user' | 'assistant', text: string): void {
  const cleaned = text.trim();
  if (!cleaned) return;
  conversationHistory.push({
    id: `turn-${crypto.randomUUID().slice(0, 8)}`,
    role,
    text: cleaned,
    timestamp: Date.now(),
  });
  if (conversationHistory.length > 16) {
    conversationHistory = conversationHistory.slice(-16);
  }
}

async function attachLocalTtsIfNeeded(
  spokenReply: string,
  config: AssistantConfig,
  existingAudio?: string,
  existingMime?: string
): Promise<{ ttsAudioBase64?: string; ttsMimeType?: string }> {
  if (
    config.voiceOutputEnabled &&
    spokenReply &&
    !existingAudio &&
    config.voiceProfile !== 'system-uk'
  ) {
    const localAudio = await synthesizeWithPiper(
      spokenReply,
      __dirname,
      config.speechRate
    );
    if (localAudio) {
      return {
        ttsAudioBase64: localAudio.audioBase64,
        ttsMimeType: localAudio.mimeType,
      };
    }
  }
  return { ttsAudioBase64: existingAudio, ttsMimeType: existingMime };
}

async function enactToolActions(
  actions: ToolActionInstruction[]
): Promise<{ affectedWindowIds: string[]; systemCommandResults: string[] }> {
  if (!windowManager) {
    return { affectedWindowIds: [], systemCommandResults: [] };
  }
  const windowActions = actions.filter((a) => a.action !== 'system_command');
  const systemActions = actions.filter(
    (a) => a.action === 'system_command' && a.systemCommand
  );

  // Pre-flight verify web window URLs so 403/broken/JSON sites self-heal automatically before rendering
  const preparedWindowActions: ToolActionInstruction[] = [];
  for (const act of windowActions) {
    if (
      (act.action === 'spawn_window' || act.action === 'update_window') &&
      act.payload?.kind === 'web'
    ) {
      // Single high-res photo resolution (e.g. "select one image and make it full screen")
      if (act.payload.singleImageQuery) {
        const single = await resolveSingleImageUrl(act.payload.singleImageQuery);
        if (single) {
          preparedWindowActions.push({
            ...act,
            title: act.title || single.title,
            payload: {
              ...act.payload,
              url: single.imageUrl,
              displayMode: 'image',
              autoResolvedNotice: `High-resolution photo via ${single.source}`,
            },
          });
          continue;
        }
      }

      if (act.payload.url) {
        const checked = await verifyOrResolveWebUrl(
          act.payload.url,
          act.title,
          act.payload.description
        );
        preparedWindowActions.push({
          ...act,
          payload: {
            ...act.payload,
            url: checked.url,
            autoResolvedNotice: checked.autoResolvedReason,
          },
        });
        continue;
      }
    }
    preparedWindowActions.push(act);
  }

  const affectedWindowIds =
    preparedWindowActions.length > 0
      ? windowManager.applyToolActions(preparedWindowActions)
      : [];

  const systemCommandResults: string[] = [];
  for (const act of systemActions) {
    if (act.systemCommand) {
      const res = await executeSafeSystemCommand(act.systemCommand);
      systemCommandResults.push(res.message);
      appendUatEvent('system', act.systemCommand.command, {
        target: act.systemCommand.target,
        ok: res.ok,
        message: res.message,
      });
    }
  }

  if (affectedWindowIds.length > 0 || windowActions.length > 0) {
    const liveWindows = windowManager.listRecords().map((w) => ({
      id: w.id,
      type: w.type,
      title: w.title,
      bounds: w.bounds,
      pinned: w.pinned,
      minimized: w.minimized,
      ...(w.payload.kind === 'web'
        ? {
            url: w.payload.url,
            displayMode: w.payload.displayMode,
            autoResolvedNotice: w.payload.autoResolvedNotice,
          }
        : {}),
    }));
    appendUatEvent('window', 'actions_enacted', {
      actions: windowActions.map((a) => a.action),
      affectedWindowIds,
      windowCount: liveWindows.length,
      windows: liveWindows,
    });
  }

  return { affectedWindowIds, systemCommandResults };
}

function registerIpcHandlers(): void {
  ipcMain.handle(
    'assistant:ask',
    async (_event, req: AskAssistantRequest): Promise<AskAssistantResponse> => {
      if (!windowManager) {
        throw new Error('Window manager not initialized');
      }
      const started = Date.now();
      const config = loadConfig();
      let workingReq = req;

      // 0. Local offline Whisper STT for LM Studio, Demo mode, and zero-cost Wake Word filtering
      const shouldUseLocalStt =
        Boolean(workingReq.audioBase64) &&
        !workingReq.text?.trim() &&
        (config.provider === 'lmstudio' ||
          config.provider === 'demo' ||
          Boolean(workingReq.wakeWordMode));

      if (shouldUseLocalStt && workingReq.audioBase64) {
        const localTranscript = await transcribeWithWhisper(
          workingReq.audioBase64,
          __dirname
        );

        if (workingReq.wakeWordMode) {
          console.log(
            `[BRAGA WAKE STT] transcript=${JSON.stringify(localTranscript || '')}`
          );
          // If a confirmation proposal is active, allow hands-free "yes" / "aye" / "cancel" without repeating "Braga"
          if (pendingProposal && localTranscript && matchConfirmationIntent(localTranscript)) {
            workingReq = { ...workingReq, text: localTranscript, wakeWordMode: false };
          } else {
            const wake = localTranscript
              ? matchWakeWord(localTranscript)
              : { matched: false, command: '' };
            // Offline wake-word gate: ignore background speech without touching any LLM
            if (!wake.matched) {
              if (localTranscript) {
                appendTranscriptEntry({
                  kind: 'wake_ignored',
                  transcript: localTranscript,
                  providerUsed: config.provider,
                  latencyMs: Date.now() - started,
                });
              }
              return {
                transcript: '',
                spokenReply: '',
                windows: windowManager.listRecords(),
                affectedWindowIds: [],
                providerUsed: config.provider,
                latencyMs: Date.now() - started,
                ignored: true,
                ignoredTranscript: localTranscript || undefined,
                historyCount: conversationHistory.length,
              };
            }
            if (!wake.command) {
              const ack = 'Listening, Stevie.';
              const tts = await attachLocalTtsIfNeeded(ack, config);
              return {
                transcript: localTranscript || 'Braga',
                spokenReply: ack,
                ...tts,
                windows: windowManager.listRecords(),
                affectedWindowIds: [],
                providerUsed: config.provider,
                latencyMs: Date.now() - started,
                wakeActivated: true,
                historyCount: conversationHistory.length,
              };
            }
            workingReq = { ...workingReq, text: wake.command, wakeWordMode: false };
          }
        } else if (workingReq.continuousListenMode) {
          console.log(
            `[BRAGA ALWAYS-ON STT] transcript=${JSON.stringify(localTranscript || '')}`
          );
          // Silently ignore ambient noise, empty captures, or common Whisper silence hallucinations
          if (!localTranscript || WHISPER_SILENCE_HALLUCINATION_RE.test(localTranscript)) {
            return {
              transcript: '',
              spokenReply: '',
              windows: windowManager.listRecords(),
              affectedWindowIds: [],
              providerUsed: config.provider,
              latencyMs: Date.now() - started,
              ignored: true,
              historyCount: conversationHistory.length,
            };
          }
          // If Stevie still says "Braga, ..." out of habit, strip the wake address cleanly
          const wake = matchWakeWord(localTranscript);
          if (wake.matched && !wake.command) {
            const ack = 'Listening, Stevie.';
            const tts = await attachLocalTtsIfNeeded(ack, config);
            return {
              transcript: localTranscript,
              spokenReply: ack,
              ...tts,
              windows: windowManager.listRecords(),
              affectedWindowIds: [],
              providerUsed: config.provider,
              latencyMs: Date.now() - started,
              wakeActivated: true,
              historyCount: conversationHistory.length,
            };
          }
          workingReq = {
            ...workingReq,
            text: wake.matched && wake.command ? wake.command : localTranscript,
          };
        } else if (localTranscript) {
          console.log(`[BRAGA STT] transcript=${JSON.stringify(localTranscript)}`);
          workingReq = { ...workingReq, text: localTranscript };
        }
      }

      // 1A. Direct voice command to open transcription / conversation history drawer
      if (
        workingReq.text &&
        workingReq.text.trim().length <= 64 &&
        (/\b(?:transcription|transcript)\s+(?:history|log|transcripts?)\b/i.test(
          workingReq.text
        ) ||
          /^(?:can\s+you\s+)?(?:please\s+)?(?:show(?:\s+me)?|open|view|pull\s+up|bring\s+up)\s+(?:my\s+|the\s+)?(?:voice|conversation|command)?\s*(?:history|log)[.?!]*$/i.test(
            workingReq.text.trim()
          ))
      ) {
        const spokenReply = 'Opening your transcription history now, Stevie.';
        const tts = await attachLocalTtsIfNeeded(spokenReply, config);
        return {
          transcript: workingReq.text.trim(),
          spokenReply,
          ...tts,
          windows: windowManager.listRecords(),
          affectedWindowIds: [],
          providerUsed: 'demo',
          latencyMs: Date.now() - started,
          openHistoryDrawer: true,
          historyCount: conversationHistory.length,
        };
      }

      // 1. Check direct confirmation/cancellation if a proposal is waiting
      if (pendingProposal && workingReq.text) {
        const intent = matchConfirmationIntent(workingReq.text);
        if (intent === 'confirm') {
          const proposal = pendingProposal;
          pendingProposal = null;
          const { affectedWindowIds, systemCommandResults } = await enactToolActions(
            proposal.actions
          );
          const spokenReply =
            systemCommandResults.length > 0
              ? `Done, Stevie. ${systemCommandResults.join('. ')}.`
              : `Done, Stevie. Enacted your request.`;
          pushHistoryTurn('assistant', spokenReply);
          const tts = await attachLocalTtsIfNeeded(spokenReply, config);
          return {
            transcript: workingReq.text,
            spokenReply,
            ...tts,
            windows: windowManager.listRecords(),
            affectedWindowIds,
            systemCommandResults,
            providerUsed: config.provider,
            latencyMs: Date.now() - started,
            historyCount: conversationHistory.length,
          };
        }
        if (intent === 'cancel') {
          pendingProposal = null;
          const spokenReply = 'Cancelled, Stevie. Standing by.';
          const tts = await attachLocalTtsIfNeeded(spokenReply, config);
          return {
            transcript: workingReq.text,
            spokenReply,
            ...tts,
            windows: windowManager.listRecords(),
            affectedWindowIds: [],
            providerUsed: config.provider,
            latencyMs: Date.now() - started,
            historyCount: conversationHistory.length,
          };
        }
      }

      // 2. Auto-attach screen capture if Stevie explicitly asks Braga to look at his screen
      let enrichedReq = workingReq;
      if (!workingReq.imageBase64 && workingReq.text && shouldCaptureScreenForQuery(workingReq.text)) {
        const snap = await capturePrimaryScreen();
        if (snap) {
          enrichedReq = {
            ...workingReq,
            imageBase64: snap.imageBase64,
            imageMimeType: snap.imageMimeType,
          };
        }
      }

      const currentWindows = windowManager.listRecords();
      const result = await processAssistantQuery(
        enrichedReq,
        currentWindows,
        config,
        conversationHistory
      );

      if (result.ignored) {
        return {
          transcript: '',
          spokenReply: '',
          windows: windowManager.listRecords(),
          affectedWindowIds: [],
          providerUsed: result.providerUsed,
          latencyMs: Date.now() - started,
          ignored: true,
          historyCount: conversationHistory.length,
        };
      }

      // 3. Check voice confirmation/cancellation on the transcribed speech when a proposal is pending
      if (pendingProposal && result.transcript) {
        const voiceIntent = matchConfirmationIntent(result.transcript);
        if (voiceIntent === 'confirm') {
          const proposal = pendingProposal;
          pendingProposal = null;
          const { affectedWindowIds, systemCommandResults } = await enactToolActions(
            proposal.actions
          );
          const spokenReply =
            systemCommandResults.length > 0
              ? `Done, Stevie. ${systemCommandResults.join('. ')}.`
              : `Confirmed and enacted, Stevie.`;
          pushHistoryTurn('assistant', spokenReply);
          const tts = await attachLocalTtsIfNeeded(spokenReply, config);
          return {
            transcript: result.transcript,
            spokenReply,
            ...tts,
            windows: windowManager.listRecords(),
            affectedWindowIds,
            systemCommandResults,
            providerUsed: result.providerUsed,
            latencyMs: Date.now() - started,
            historyCount: conversationHistory.length,
          };
        }
        if (voiceIntent === 'cancel') {
          pendingProposal = null;
          const spokenReply = 'No problem, Stevie — cancelled.';
          const tts = await attachLocalTtsIfNeeded(spokenReply, config);
          return {
            transcript: result.transcript,
            spokenReply,
            ...tts,
            windows: windowManager.listRecords(),
            affectedWindowIds: [],
            providerUsed: result.providerUsed,
            latencyMs: Date.now() - started,
            historyCount: conversationHistory.length,
          };
        }
      }

      // 4. If user spoke a screen-awareness question via audio, capture screen and re-run Vision once!
      if (
        !enrichedReq.imageBase64 &&
        result.transcript &&
        shouldCaptureScreenForQuery(result.transcript) &&
        !result.error
      ) {
        const snap = await capturePrimaryScreen();
        if (snap) {
          const visionResult = await processAssistantQuery(
            {
              text: result.transcript,
              imageBase64: snap.imageBase64,
              imageMimeType: snap.imageMimeType,
              focusedWindowId: req.focusedWindowId,
              skipConfirmation: req.skipConfirmation,
            },
            currentWindows,
            config,
            conversationHistory
          );
          Object.assign(result, visionResult);
        }
      }

      if (result.transcript && !result.error) {
        pushHistoryTurn('user', result.transcript);
      }

      // Reuse an already-open web window unless Stevie explicitly asked for a new window
      result.actions = resolveWebWindowReuse(
        result.actions,
        currentWindows,
        result.transcript || workingReq.text || ''
      );

      // 5. Optional confirmation gate before enacting actions (off by default; toggleable in Settings)
      const hasActions = result.actions.length > 0;
      const shouldConfirm =
        hasActions && !req.skipConfirmation && Boolean(config.confirmBeforeEnact);

      if (shouldConfirm) {
        const descriptions = result.actions.map(describeToolAction);
        const summary = descriptions.join(', ');
        const proposal: PendingActionProposal = {
          id: `prop-${crypto.randomUUID().slice(0, 8)}`,
          transcript: result.transcript,
          summary,
          actions: result.actions,
          descriptions,
        };
        pendingProposal = proposal;

        const confirmSpeech = `Ready to ${descriptions[0].toLowerCase()}${
          descriptions.length > 1
            ? ` and ${descriptions.length - 1} more action${descriptions.length > 2 ? 's' : ''}`
            : ''
        } — shall I go ahead, Stevie?`;
        const tts = await attachLocalTtsIfNeeded(confirmSpeech, config);

        return {
          transcript: result.transcript,
          spokenReply: confirmSpeech,
          ...tts,
          windows: windowManager.listRecords(),
          affectedWindowIds: [],
          providerUsed: result.providerUsed,
          latencyMs: Date.now() - started,
          awaitingConfirmation: true,
          pendingProposal: proposal,
          groundingSources: result.groundingSources,
          historyCount: conversationHistory.length,
        };
      }

      // 6. Enact immediately
      pendingProposal = null;
      const { affectedWindowIds, systemCommandResults } = await enactToolActions(
        result.actions
      );

      if (result.spokenReply && !result.error) {
        pushHistoryTurn('assistant', result.spokenReply);
      }

      const tts = await attachLocalTtsIfNeeded(
        result.spokenReply,
        config,
        result.ttsAudioBase64,
        result.ttsMimeType
      );

      const totalLatencyMs = Date.now() - started;
      if (result.transcript) {
        appendTranscriptEntry({
          kind: 'exchange',
          transcript: result.transcript,
          spokenReply: result.spokenReply,
          providerUsed: result.providerUsed,
          latencyMs: totalLatencyMs,
          actionsSummary: result.actions.map(describeToolAction),
          error: result.error,
        });
      }

      return {
        transcript: result.transcript,
        spokenReply: result.spokenReply,
        ...tts,
        windows: windowManager.listRecords(),
        affectedWindowIds,
        systemCommandResults:
          systemCommandResults.length > 0 ? systemCommandResults : undefined,
        providerUsed: result.providerUsed,
        latencyMs: totalLatencyMs,
        error: result.error,
        groundingSources: result.groundingSources,
        historyCount: conversationHistory.length,
      };
    }
  );

  ipcMain.handle(
    'assistant:confirm-actions',
    async (_event, proposalId?: string): Promise<AskAssistantResponse> => {
      if (!windowManager) {
        throw new Error('Window manager not initialized');
      }
      const started = Date.now();
      const config = loadConfig();
      const proposal = pendingProposal;
      if (!proposal || (proposalId && proposal.id !== proposalId)) {
        return {
          transcript: '',
          spokenReply: 'There are no pending actions to confirm, Stevie.',
          windows: windowManager.listRecords(),
          affectedWindowIds: [],
          providerUsed: config.provider,
          latencyMs: Date.now() - started,
          historyCount: conversationHistory.length,
        };
      }

      pendingProposal = null;
      const { affectedWindowIds, systemCommandResults } = await enactToolActions(
        proposal.actions
      );
      const spokenReply =
        systemCommandResults.length > 0
          ? `Done, Stevie. ${systemCommandResults.join('. ')}.`
          : `Done, Stevie. ${proposal.descriptions[0]}.`;
      pushHistoryTurn('assistant', spokenReply);
      const tts = await attachLocalTtsIfNeeded(spokenReply, config);

      return {
        transcript: proposal.transcript,
        spokenReply,
        ...tts,
        windows: windowManager.listRecords(),
        affectedWindowIds,
        systemCommandResults:
          systemCommandResults.length > 0 ? systemCommandResults : undefined,
        providerUsed: config.provider,
        latencyMs: Date.now() - started,
        historyCount: conversationHistory.length,
      };
    }
  );

  ipcMain.handle('assistant:cancel-actions', () => {
    pendingProposal = null;
  });

  ipcMain.handle('assistant:get-history', () => loadTranscriptHistory(200));

  ipcMain.handle('assistant:get-history-path', () => getHistoryFilePath());

  ipcMain.handle('assistant:reveal-history-file', () => {
    const filePath = getHistoryFilePath();
    try {
      shell.showItemInFolder(filePath);
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle(
    'uat:log-event',
    (
      _event,
      payload: {
        category: 'window' | 'webview' | 'system' | 'error';
        event: string;
        details?: Record<string, unknown>;
      }
    ) => {
      appendUatEvent(payload.category, payload.event, payload.details);
    }
  );

  ipcMain.handle('assistant:clear-history', () => {
    conversationHistory = [];
    pendingProposal = null;
    clearTranscriptHistory();
  });

  ipcMain.handle('screen:capture', async () => capturePrimaryScreen());

  ipcMain.handle('telemetry:get', () => collectSystemTelemetry());

  ipcMain.handle('shell:open-external', async (_event, url: string) => {
    const safe = isSafeHttpUrl(url);
    if (!safe) return false;
    await shell.openExternal(safe);
    return true;
  });

  ipcMain.handle(
    'web:resolve-fallback',
    async (
      _event,
      req: {
        failedUrl: string;
        title?: string;
        description?: string;
        errorReason?: string;
        attemptedUrls?: string[];
      }
    ) => {
      const res = await resolveWorkingWebUrl(req);
      appendUatEvent('webview', 'auto_heal', {
        failedUrl: req.failedUrl,
        errorReason: req.errorReason,
        resolvedUrl: res.resolvedUrl,
        reason: res.reason,
        status: res.status,
      });
      return res;
    }
  );

  ipcMain.handle('lmstudio:list-models', async (_event, baseUrl?: string) => {
    const cfg = loadConfig();
    return fetchLmStudioModels(baseUrl || cfg.lmStudioBaseUrl);
  });

  ipcMain.handle('windows:list', () => windowManager?.listRecords() ?? []);

  ipcMain.handle('windows:get', (_event, id: string) =>
    windowManager?.getRecord(id) ?? null
  );

  ipcMain.handle(
    'windows:update-payload',
    (
      _event,
      args: { id: string; payload: InsightPayload; title?: string }
    ) => windowManager?.updateWindow(args.id, args.payload, args.title) ?? null
  );

  ipcMain.handle(
    'windows:action',
    (_event, args: { action: SingleWindowAction; id: string }) =>
      windowManager?.performWindowAction(args.action, args.id) ?? []
  );

  ipcMain.handle('windows:arrange', (_event, mode: ArrangeMode) =>
    windowManager?.arrangeWindows(mode) ?? []
  );

  ipcMain.handle('config:get', () => loadConfig());

  ipcMain.handle('config:save', (_event, partial: Partial<AssistantConfig>) => {
    const prev = loadConfig();
    const updated = saveConfig(partial);
    if (updated.alwaysOnTopHub !== prev.alwaysOnTopHub) {
      windowManager?.setHubAlwaysOnTop(updated.alwaysOnTopHub);
    }
    if (updated.globalShortcut !== prev.globalShortcut) {
      bindGlobalShortcut(updated.globalShortcut);
    }
    return updated;
  });

  ipcMain.handle(
    'voice:preview',
    async (
      _event,
      args: { text: string; voiceProfile?: VoiceProfile; speechRate?: number }
    ) => {
      const cfg = loadConfig();
      const profile = args.voiceProfile ?? cfg.voiceProfile;
      const rate = args.speechRate ?? cfg.speechRate;
      if (profile === 'system-uk') {
        return {};
      }
      const localAudio = await synthesizeWithPiper(args.text, __dirname, rate);
      if (localAudio) {
        return {
          ttsAudioBase64: localAudio.audioBase64,
          ttsMimeType: localAudio.mimeType,
        };
      }
      return {};
    }
  );

  ipcMain.handle(
    'hub:control',
    (_event, action: 'minimize' | 'toggleMaximize' | 'close') => {
      const hub = windowManager?.getHubWindow();
      if (!hub) return;
      if (action === 'minimize') {
        hub.minimize();
      } else if (action === 'toggleMaximize') {
        if (hub.isMaximized()) hub.unmaximize();
        else hub.maximize();
      } else if (action === 'close') {
        hub.hide();
      }
    }
  );
}

// Allow spoken welcome transmission on launch without requiring a prior click gesture
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const gotSingleLock = app.requestSingleInstanceLock();
if (!gotSingleLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const cfg = loadConfig();
    windowManager?.createOrFocusHub(cfg.alwaysOnTopHub);
  });

  app.whenReady().then(() => {
    // Use a standard desktop Chrome User-Agent so embedded webviews aren't rejected as Electron bots
    session.defaultSession.setUserAgent(DESKTOP_CHROME_UA);

    // Allow microphone & camera access automatically for Braga voice/webcam capture
    session.defaultSession.setPermissionRequestHandler(
      (_webContents, permission, callback) => {
        if (permission === 'media') {
          callback(true);
          return;
        }
        callback(false);
      }
    );

    const cfg = loadConfig();
    windowManager = new WindowManager(__dirname);
    registerIpcHandlers();
    windowManager.createOrFocusHub(cfg.alwaysOnTopHub);
    bindGlobalShortcut(cfg.globalShortcut);
    setupTray();
    // Warm up the persistent CUDA whisper-server in the background for ~100ms STT
    void startWhisperServer(__dirname);

    app.on('activate', () => {
      windowManager?.createOrFocusHub(loadConfig().alwaysOnTopHub);
    });
  });

  app.on('before-quit', () => {
    windowManager?.setQuitting(true);
    globalShortcut.unregisterAll();
    stopWhisperServer();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
