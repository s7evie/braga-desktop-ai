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
import {
  type DismissedOverlayResult,
  WEBVIEW_POPUP_CLEANER_SCRIPT,
} from '../src/utils/webPopupCleaner';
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
import { tryHandleLiveToolQuery } from './liveTools';
import { synthesizeWithPiper } from './localTts';
import { capturePrimaryScreen } from './screenCapture';
import {
  executeSafeSystemCommand,
  isSafeHttpUrl,
  readClipboardSafe,
} from './systemControl';
import { collectSystemTelemetry } from './systemTelemetry';
import {
  DESKTOP_CHROME_UA,
  resolveIplayerEpisodeUrl,
  resolveIplayerShowUrl,
  resolveSingleImageUrl,
  resolveWorkingWebUrl,
  shouldOpenInDesktopBrowser,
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
let lastDesktopPortal: 'iplayer' | 'netflix' | 'disney' | 'prime' | 'channel4' | 'itv' | null =
  null;
let lastDesktopUrl: string | null = null;

function detectStreamingPortal(
  url: string
): 'iplayer' | 'netflix' | 'disney' | 'prime' | 'channel4' | 'itv' | null {
  if (/bbc\.co\.uk\/iplayer/i.test(url)) return 'iplayer';
  if (/netflix\.com/i.test(url)) return 'netflix';
  if (/disneyplus\.com/i.test(url)) return 'disney';
  if (/primevideo\.com|amazon\.co\.uk\/gp\/video/i.test(url)) return 'prime';
  if (/channel4\.com/i.test(url)) return 'channel4';
  if (/itv\.com/i.test(url)) return 'itv';
  return null;
}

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
  actions: ToolActionInstruction[],
  opts?: { wantsNewTab?: boolean }
): Promise<{
  affectedWindowIds: string[];
  systemCommandResults: string[];
  updatedConfig?: AssistantConfig;
}> {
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

      if (
        act.payload.scrollAction ||
        act.payload.reloadNonce ||
        act.payload.cleanPopupsNonce ||
        act.payload.clickAction ||
        typeof act.payload.zoomFactor === 'number'
      ) {
        preparedWindowActions.push(act);
        continue;
      }

      if (act.payload.url) {
        // Hybrid routing: signed-in & DRM sites (iPlayer, Netflix, Gmail, Outlook, Calendar) open in the signed-in desktop browser
        if (
          act.payload.displayMode !== 'image' &&
          shouldOpenInDesktopBrowser(act.payload.url)
        ) {
          let targetUrl = act.payload.url;
          // If LLM returned bare iPlayer homepage while title names a specific show (e.g. "BBC iPlayer - Strike"), convert to iPlayer search
          if (
            /^https?:\/\/(?:www\.)?bbc\.co\.uk\/iplayer\/?$/i.test(targetUrl) &&
            act.title
          ) {
            const showFromTitle = act.title
              .replace(/^bbc\s+iplayer\s*[-–—:|]*\s*/i, '')
              .replace(/\s*[-–—:|]*\s*bbc\s+iplayer$/i, '')
              .trim();
            if (
              showFromTitle &&
              !/^(?:bbc\s+iplayer|home|home\s*page|main\s*page|start|index|website)$/i.test(
                showFromTitle
              )
            ) {
              targetUrl = `https://www.bbc.co.uk/iplayer/search?q=${encodeURIComponent(showFromTitle)}`;
            }
          }
          systemActions.push({
            action: 'system_command',
            systemCommand: {
              command: 'open_url',
              target: targetUrl,
              label: act.title || targetUrl,
            },
          });
          continue;
        }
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
  let updatedConfig: AssistantConfig | undefined;

  for (const act of systemActions) {
    if (act.systemCommand) {
      if (act.systemCommand.command === 'update_config') {
        const prevCfg = loadConfig();
        let patch: Partial<AssistantConfig> = {};
        if (act.systemCommand.target === 'speech_faster') {
          patch = {
            speechRate: Math.min(1.5, Number(((prevCfg.speechRate || 1.25) + 0.15).toFixed(2))),
          };
        } else if (act.systemCommand.target === 'speech_slower') {
          patch = {
            speechRate: Math.max(0.75, Number(((prevCfg.speechRate || 1.25) - 0.15).toFixed(2))),
          };
        } else {
          try {
            patch = JSON.parse(act.systemCommand.target) as Partial<AssistantConfig>;
          } catch {
            patch = {};
          }
        }
        updatedConfig = saveConfig(patch);
        if (
          typeof patch.alwaysOnTopHub === 'boolean' &&
          patch.alwaysOnTopHub !== prevCfg.alwaysOnTopHub
        ) {
          windowManager.setHubAlwaysOnTop(updatedConfig.alwaysOnTopHub);
        }
        systemCommandResults.push(
          `Updated setting: ${act.systemCommand.label || act.systemCommand.target}`
        );
        appendUatEvent('system', 'update_config', { patch });
        continue;
      }

      if (
        act.systemCommand.command === 'focus_app' ||
        act.systemCommand.command === 'maximize_app' ||
        act.systemCommand.command === 'open_url'
      ) {
        windowManager.unpinAllInsightWindows();
      }
      let effectiveCmd = act.systemCommand;
      if (effectiveCmd.command === 'open_url') {
        const portal = detectStreamingPortal(effectiveCmd.target);
        if (portal) {
          lastDesktopPortal = portal;
        }
        // Resolve BBC iPlayer search URLs to the verified programme/episode page before opening in Chrome
        try {
          const parsedUrl = new URL(effectiveCmd.target);
          if (
            /(^|\.)bbc\.co\.uk$/i.test(parsedUrl.hostname) &&
            /^\/iplayer\/search\/?$/i.test(parsedUrl.pathname)
          ) {
            const qParam = (
              parsedUrl.searchParams.get('q') ||
              parsedUrl.searchParams.get('d') ||
              ''
            ).trim();
            if (qParam) {
              const resolved = await resolveIplayerShowUrl(qParam);
              effectiveCmd = {
                ...effectiveCmd,
                target: resolved.url,
              };
            }
          }
        } catch {
          // Keep original URL
        }
      }
      const shouldReuseDesktopTab =
        effectiveCmd.command === 'open_url' &&
        Boolean(lastDesktopUrl) &&
        !opts?.wantsNewTab;

      const res = await executeSafeSystemCommand(
        effectiveCmd,
        windowManager.listRecords(),
        { reuseBrowserTab: shouldReuseDesktopTab }
      );
      if (effectiveCmd.command === 'open_url' && res.ok) {
        lastDesktopUrl = effectiveCmd.target;
      }
      systemCommandResults.push(res.message);
      appendUatEvent('system', effectiveCmd.command, {
        target: effectiveCmd.target,
        reusedTab: shouldReuseDesktopTab,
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

  return { affectedWindowIds, systemCommandResults, updatedConfig };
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
              const ack = 'Listening.';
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
            const ack = 'Listening.';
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
        const spokenReply = 'Opening your transcription history.';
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
              ? `Done. ${systemCommandResults.join('. ')}.`
              : 'Done. Request enacted.';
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
          const spokenReply = 'Cancelled. Standing by.';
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

      // 1B. Live local hardware/weather/market/calendar/email tools (BL-06, BL-08, BL-17)
      if (workingReq.text && !workingReq.imageBase64) {
        const liveResult = await tryHandleLiveToolQuery(workingReq.text, config);
        if (liveResult) {
          pendingProposal = null;
          const currentWins = windowManager.listRecords();
          const finalActions = resolveWebWindowReuse(
            liveResult.actions,
            currentWins,
            liveResult.transcript
          );
          const { affectedWindowIds, systemCommandResults, updatedConfig } =
            await enactToolActions(finalActions);
          pushHistoryTurn('user', liveResult.transcript);
          pushHistoryTurn('assistant', liveResult.spokenReply);
          const effectiveCfg = updatedConfig ?? config;
          const tts = await attachLocalTtsIfNeeded(liveResult.spokenReply, effectiveCfg);
          const totalLatencyMs = Date.now() - started;
          appendTranscriptEntry({
            kind: 'exchange',
            transcript: liveResult.transcript,
            spokenReply: liveResult.spokenReply,
            providerUsed: config.provider,
            latencyMs: totalLatencyMs,
            actionsSummary: finalActions.map(describeToolAction),
          });
          return {
            transcript: liveResult.transcript,
            spokenReply: liveResult.spokenReply,
            ...tts,
            windows: windowManager.listRecords(),
            affectedWindowIds,
            systemCommandResults:
              systemCommandResults.length > 0 ? systemCommandResults : undefined,
            updatedConfig,
            providerUsed: config.provider,
            latencyMs: totalLatencyMs,
            historyCount: conversationHistory.length,
          };
        }
      }

      // 1C. Follow-up episode or show request right after opening a desktop streaming portal (reuses active Chrome tab!)
      if (
        workingReq.text &&
        !workingReq.imageBase64 &&
        lastDesktopPortal &&
        windowManager.listRecords().filter((w) => w.type === 'web').length === 0
      ) {
        const wantsNewTab = /\bnew\s+tab\b/i.test(workingReq.text);

        // Episode selector on an open BBC iPlayer series page (e.g. "Series 1, episode 1", "Episode 2", "See you at episode one")
        if (
          lastDesktopPortal === 'iplayer' &&
          lastDesktopUrl &&
          /\/iplayer\/episodes?\//i.test(lastDesktopUrl)
        ) {
          const epMatch = workingReq.text
            .toLowerCase()
            .match(
              /\bepisode\s+(one|two|three|four|five|six|seven|eight|nine|ten|\d{1,2})\b/i
            );
          if (epMatch) {
            const wordToNum: Record<string, number> = {
              one: 1,
              two: 2,
              three: 3,
              four: 4,
              five: 5,
              six: 6,
              seven: 7,
              eight: 8,
              nine: 9,
              ten: 10,
            };
            const rawNum = epMatch[1].toLowerCase();
            const epNum = wordToNum[rawNum] ?? Number(rawNum);
            const episodeUrl = await resolveIplayerEpisodeUrl(lastDesktopUrl, epNum);
            if (episodeUrl) {
              const spokenReply = `Opening episode ${epNum}.`;
              const acts: ToolActionInstruction[] = [
                {
                  action: 'system_command',
                  systemCommand: {
                    command: 'open_url',
                    target: episodeUrl,
                    label: `Episode ${epNum}`,
                  },
                },
              ];
              const { affectedWindowIds, systemCommandResults } =
                await enactToolActions(acts, { wantsNewTab });
              pushHistoryTurn('user', workingReq.text.trim());
              pushHistoryTurn('assistant', spokenReply);
              const tts = await attachLocalTtsIfNeeded(spokenReply, config);
              const totalLatencyMs = Date.now() - started;
              appendTranscriptEntry({
                kind: 'exchange',
                transcript: workingReq.text.trim(),
                spokenReply,
                providerUsed: 'demo',
                latencyMs: totalLatencyMs,
                actionsSummary: acts.map(describeToolAction),
              });
              return {
                transcript: workingReq.text.trim(),
                spokenReply,
                ...tts,
                windows: windowManager.listRecords(),
                affectedWindowIds,
                systemCommandResults,
                providerUsed: 'demo',
                latencyMs: totalLatencyMs,
                historyCount: conversationHistory.length,
              };
            }
          }
        }

        const portalShowMatch = workingReq.text
          .trim()
          .replace(/[.?!]+$/g, '')
          .match(
            /^(?:(?:ok|okay|yes|yeah|no),?\s+)?(?:can\s+you\s+|could\s+you\s+)?(?:please\s+)?(?:open|play|watch|find)[,\s]+(.+)$/i
          );
        if (portalShowMatch) {
          const candidateShow = portalShowMatch[1]
            .replace(/[,]+/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
          const isOtherDomainOrCommand =
            /^(?:the\s+|my\s+|a\s+)?(?:full\s*screen|maximised?|maximized?|webcam|camera|telemetry|pc\s+telemetry|calculator|chrome|edge|browser|notepad|spotify|vscode|vs\s+code|terminal|powershell|settings|task\s+manager|explorer|downloads|documents|desktop|pictures|music|videos|bbc\s+(?:news|sport|business|weather|iplayer)|iplayer|netflix|disney|prime|youtube|gmail|outlook|calendar|timer|stopwatch|notes|history|transcription|home\s*page)/i.test(
              candidateShow
            ) ||
            /\b(on\s+spotify|on\s+youtube|in\s+a\s+new\s+window|folder|screenshot|clipboard)\b/i.test(
              candidateShow
            );
          if (candidateShow.length >= 2 && candidateShow.length <= 60 && !isOtherDomainOrCommand) {
            let targetUrl = '';
            let spokenReply = '';
            if (lastDesktopPortal === 'iplayer') {
              const resolved = await resolveIplayerShowUrl(candidateShow);
              targetUrl = resolved.url;
              spokenReply = resolved.matchedSlug
                ? `Opening ${candidateShow} on BBC iPlayer.`
                : `Searching BBC iPlayer for ${candidateShow}.`;
            } else if (lastDesktopPortal === 'netflix') {
              targetUrl = `https://www.netflix.com/search?q=${encodeURIComponent(candidateShow)}`;
              spokenReply = `Searching Netflix for ${candidateShow}.`;
            } else if (lastDesktopPortal === 'prime') {
              targetUrl = `https://www.primevideo.com/search/ref=atv_nb_sr?phrase=${encodeURIComponent(candidateShow)}`;
              spokenReply = `Searching Prime Video for ${candidateShow}.`;
            } else if (lastDesktopPortal === 'itv') {
              targetUrl = `https://www.itv.com/watch/search?q=${encodeURIComponent(candidateShow)}`;
              spokenReply = `Searching ITVX for ${candidateShow}.`;
            } else if (lastDesktopPortal === 'channel4') {
              targetUrl = `https://www.channel4.com/search?q=${encodeURIComponent(candidateShow)}`;
              spokenReply = `Searching Channel 4 for ${candidateShow}.`;
            }
            if (targetUrl) {
              const acts: ToolActionInstruction[] = [
                {
                  action: 'system_command',
                  systemCommand: {
                    command: 'open_url',
                    target: targetUrl,
                    label: candidateShow,
                  },
                },
              ];
              const { affectedWindowIds, systemCommandResults } =
                await enactToolActions(acts);
              pushHistoryTurn('user', workingReq.text.trim());
              pushHistoryTurn('assistant', spokenReply);
              const tts = await attachLocalTtsIfNeeded(spokenReply, config);
              const totalLatencyMs = Date.now() - started;
              appendTranscriptEntry({
                kind: 'exchange',
                transcript: workingReq.text.trim(),
                spokenReply,
                providerUsed: 'demo',
                latencyMs: totalLatencyMs,
                actionsSummary: acts.map(describeToolAction),
              });
              return {
                transcript: workingReq.text.trim(),
                spokenReply,
                ...tts,
                windows: windowManager.listRecords(),
                affectedWindowIds,
                systemCommandResults,
                providerUsed: 'demo',
                latencyMs: totalLatencyMs,
                historyCount: conversationHistory.length,
              };
            }
          }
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
              ? `Done. ${systemCommandResults.join('. ')}.`
              : 'Confirmed and enacted.';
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
          const spokenReply = 'No problem — cancelled.';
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
        } — shall I go ahead?`;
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
      const wantsNewTab = /\bnew\s+tab\b/i.test(result.transcript || workingReq.text || '');
      const { affectedWindowIds, systemCommandResults, updatedConfig } =
        await enactToolActions(result.actions, { wantsNewTab });

      let finalSpokenReply = result.spokenReply;

      // Enrich spoken reply for clipboard read/summarise/grammar (BL-13)
      const clipAct = result.actions.find(
        (a) => a.action === 'system_command' && a.systemCommand?.command === 'read_clipboard'
      );
      if (clipAct?.systemCommand) {
        const clipText = readClipboardSafe();
        if (!clipText) {
          finalSpokenReply = 'Your clipboard is currently empty.';
        } else if (clipAct.systemCommand.target === 'read') {
          finalSpokenReply = `Your clipboard says: ${clipText.slice(0, 260)}`;
        } else {
          const clipPrompt =
            clipAct.systemCommand.target === 'grammar'
              ? `Fix the grammar and spelling in this clipboard text and reply concisely with the improved version in UK English (no windows):\n\n${clipText.slice(0, 1200)}`
              : `Summarise this clipboard text in 1 or 2 concise UK English sentences (no windows):\n\n${clipText.slice(0, 1500)}`;
          const summaryRes = await processAssistantQuery(
            { text: clipPrompt },
            [],
            config,
            []
          );
          if (summaryRes.spokenReply && !summaryRes.error) {
            finalSpokenReply = summaryRes.spokenReply;
          } else {
            finalSpokenReply = `Clipboard excerpt: ${clipText.slice(0, 240)}`;
          }
        }
      } else if (
        systemCommandResults.length > 0 &&
        result.actions.some(
          (a) =>
            a.action === 'system_command' &&
            (a.systemCommand?.command === 'find_files' ||
              a.systemCommand?.command === 'export_window' ||
              a.systemCommand?.command === 'save_screenshot')
        )
      ) {
        finalSpokenReply = systemCommandResults[0];
      }

      if (finalSpokenReply && !result.error) {
        pushHistoryTurn('assistant', finalSpokenReply);
      }

      const effectiveConfig = updatedConfig ?? config;
      const tts = await attachLocalTtsIfNeeded(
        finalSpokenReply,
        effectiveConfig,
        result.ttsAudioBase64,
        result.ttsMimeType
      );

      const totalLatencyMs = Date.now() - started;
      if (result.transcript) {
        appendTranscriptEntry({
          kind: 'exchange',
          transcript: result.transcript,
          spokenReply: finalSpokenReply,
          providerUsed: result.providerUsed,
          latencyMs: totalLatencyMs,
          actionsSummary: result.actions.map(describeToolAction),
          error: result.error,
        });
      }

      return {
        transcript: result.transcript,
        spokenReply: finalSpokenReply,
        ...tts,
        windows: windowManager.listRecords(),
        affectedWindowIds,
        systemCommandResults:
          systemCommandResults.length > 0 ? systemCommandResults : undefined,
        updatedConfig,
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
          spokenReply: 'There are no pending actions to confirm.',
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
          ? `Done. ${systemCommandResults.join('. ')}.`
          : `Done. ${proposal.descriptions[0]}.`;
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

  app.on('web-contents-created', (_event, contents) => {
    if (contents.getType() !== 'webview') return;

    const runSubframeCleanup = () => {
      if (contents.isDestroyed()) return;
      const frames = contents.mainFrame?.framesInSubtree || [];
      for (const frame of frames) {
        if (frame.isDestroyed()) continue;
        void frame
          .executeJavaScript(WEBVIEW_POPUP_CLEANER_SCRIPT, true)
          .then((res) => {
            const dismissed = res as DismissedOverlayResult | null;
            if (!dismissed) return;
            appendUatEvent('webview', dismissed.action, {
              url: frame.url || contents.getURL(),
              label: dismissed.label,
              frame: frame === contents.mainFrame ? 'main' : 'subframe',
            });
          })
          .catch(() => {});
      }
    };

    contents.on('did-finish-load', () => {
      setTimeout(runSubframeCleanup, 300);
      setTimeout(runSubframeCleanup, 1500);
      setTimeout(runSubframeCleanup, 3500);
    });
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
