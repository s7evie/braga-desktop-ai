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
import { CliVirtualWindowStore } from './cliHarness';
import type {
  ArrangeMode,
  AskAssistantRequest,
  AskAssistantResponse,
  AssistantConfig,
  ConversationTurn,
  InsightPayload,
  InsightWindowRecord,
  MemoryCategory,
  PendingActionProposal,
  SingleWindowAction,
  ToolActionInstruction,
  VoiceProfile,
} from '../src/types/assistant';
import {
  type DismissedOverlayResult,
  WEBVIEW_POPUP_CLEANER_SCRIPT,
} from '../src/utils/webPopupCleaner';
import { browserBridge } from './browserBridge';
import { loadConfig, saveConfig } from './configStore';
import {
  appendTranscriptEntry,
  appendUatEvent,
  clearTranscriptHistory,
  getHistoryFilePath,
  loadTranscriptHistory,
} from './historyStore';
import {
  addItemsToList,
  clearNamedList,
  getListByName,
  normaliseListId,
  splitListItems,
  syncListItemsFromNotes,
  updateListItemState,
} from './listsStore';
import {
  startWhisperServer,
  stopWhisperServer,
  transcribeWithWhisper,
} from './localStt';
import { tryHandleLiveToolQuery } from './liveTools';
import { synthesizeWithPiper } from './localTts';
import {
  addMemoryFact,
  clearMemoryFacts,
  deleteMemoryFactById,
  forgetMemoryByTopic,
  loadMemoryFacts,
} from './memoryStore';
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
let lastDesktopPortalUpdatedAt = 0;
let lastDesktopUrl: string | null = null;
const PORTAL_FOLLOWUP_TTL_MS = 120_000;
const MASKED_KEY_SENTINEL = '••••••••';

const ALLOWED_VOICE_CONFIG_KEYS = new Set<keyof AssistantConfig>([
  'alwaysListeningMode',
  'wakeWordEnabled',
  'voiceOutputEnabled',
  'speechRate',
  'alwaysOnTopHub',
  'bargeInEnabled',
  'followUpWindowEnabled',
]);

function isBragaAppOrigin(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false;
  if (/^file:\/\//i.test(rawUrl)) return true;
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl && rawUrl.startsWith(devUrl)) return true;
  return false;
}

function sanitizeConfigForRenderer(cfg: AssistantConfig): AssistantConfig {
  return {
    ...cfg,
    geminiApiKey: cfg.geminiApiKey ? MASKED_KEY_SENTINEL : '',
    openaiApiKey: cfg.openaiApiKey ? MASKED_KEY_SENTINEL : '',
  };
}
const cliVirtualStore = new CliVirtualWindowStore();

interface CliExecOptions {
  dryRunSideEffects?: boolean;
  simulateBridgeConnected?: boolean;
}

interface CliAskResponse extends AskAssistantResponse {
  resolvedActions?: ToolActionInstruction[];
  lastDesktopUrl?: string | null;
  lastDesktopPortal?: string | null;
  routeTaken?: string;
}

function getActiveWindows(dryRun?: boolean): InsightWindowRecord[] {
  if (dryRun && cliVirtualStore.isActive()) {
    return cliVirtualStore.getAll();
  }
  return windowManager?.listRecords() ?? [];
}

function applyVirtualWindowActions(actions: ToolActionInstruction[]): string[] {
  return cliVirtualStore.applyActions(actions);
}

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
  opts?: {
    wantsNewTab?: boolean;
    autoPlay?: boolean;
    wantsFullScreen?: boolean;
    dryRun?: boolean;
  }
): Promise<{
  affectedWindowIds: string[];
  systemCommandResults: string[];
  updatedConfig?: AssistantConfig;
  resolvedActions: ToolActionInstruction[];
}> {
  if (!windowManager) {
    return { affectedWindowIds: [], systemCommandResults: [], resolvedActions: [] };
  }
  const dryRun = Boolean(opts?.dryRun);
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
      ? dryRun
        ? applyVirtualWindowActions(preparedWindowActions)
        : windowManager.applyToolActions(preparedWindowActions)
      : [];

  const systemCommandResults: string[] = [];
  const resolvedSystemActions: ToolActionInstruction[] = [];
  let updatedConfig: AssistantConfig | undefined;

  for (const act of systemActions) {
    if (act.systemCommand) {
      if (act.systemCommand.command === 'update_config') {
        resolvedSystemActions.push(act);
        if (dryRun) {
          systemCommandResults.push(
            `DRY_RUN: update_config -> ${act.systemCommand.label || act.systemCommand.target}`
          );
          continue;
        }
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
            const rawPatch = JSON.parse(act.systemCommand.target) as Record<string, unknown>;
            for (const [k, v] of Object.entries(rawPatch)) {
              if (ALLOWED_VOICE_CONFIG_KEYS.has(k as keyof AssistantConfig)) {
                (patch as Record<string, unknown>)[k] = v;
              }
            }
          } catch {
            patch = {};
          }
        }
        if (Object.keys(patch).length === 0) {
          systemCommandResults.push('Ignored disallowed config change.');
          continue;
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
        !dryRun &&
        (act.systemCommand.command === 'focus_app' ||
          act.systemCommand.command === 'maximize_app' ||
          act.systemCommand.command === 'open_url')
      ) {
        windowManager.unpinAllInsightWindows();
      }
      let effectiveCmd = act.systemCommand;
      if (effectiveCmd.command === 'open_url') {
        const portal = detectStreamingPortal(effectiveCmd.target);
        if (portal) {
          lastDesktopPortal = portal;
          lastDesktopPortalUpdatedAt = Date.now();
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
      resolvedSystemActions.push({
        action: 'system_command',
        systemCommand: effectiveCmd,
      });

      if (dryRun) {
        if (effectiveCmd.command === 'open_url') {
          lastDesktopUrl = effectiveCmd.target;
        }
        systemCommandResults.push(
          `DRY_RUN: ${effectiveCmd.command} -> ${effectiveCmd.target}`
        );
        continue;
      }

      const shouldReuseDesktopTab =
        effectiveCmd.command === 'open_url' &&
        Boolean(lastDesktopUrl) &&
        !opts?.wantsNewTab;

      let res: { ok: boolean; message: string } | null = null;

      // Prefer the native Braga Edge/Chrome Companion Extension when connected (no clipboard tricks, real tab & Play button control!)
      if (browserBridge.isConnected()) {
        if (effectiveCmd.command === 'open_url') {
          const bridgeRes = await browserBridge.sendCommand(
            'navigate',
            {
              url: effectiveCmd.target,
              newTab: Boolean(opts?.wantsNewTab),
              matchHost: !opts?.wantsNewTab,
              maximize: Boolean(opts?.wantsFullScreen),
              autoPlay: Boolean(opts?.autoPlay),
            },
            opts?.autoPlay ? 12_000 : 8_000
          );
          if (bridgeRes?.ok) {
            res = { ok: true, message: bridgeRes.message };
          }
        } else if (effectiveCmd.command === 'media_control') {
          if (effectiveCmd.target === 'browser_back') {
            const bridgeRes = await browserBridge.sendCommand('go_back');
            if (bridgeRes?.ok) res = { ok: true, message: bridgeRes.message };
          } else if (effectiveCmd.target === 'browser_forward') {
            const bridgeRes = await browserBridge.sendCommand('go_forward');
            if (bridgeRes?.ok) res = { ok: true, message: bridgeRes.message };
          } else if (
            effectiveCmd.target === 'play_pause' &&
            lastDesktopPortal &&
            windowManager.listRecords().filter((w) => w.type === 'web').length === 0
          ) {
            const bridgeRes = await browserBridge.sendCommand('click_element', {
              target: 'play',
            });
            if (bridgeRes?.ok) {
              res = { ok: true, message: bridgeRes.message };
            }
          }
        }
      }

      if (!res) {
        res = await executeSafeSystemCommand(
          effectiveCmd,
          windowManager.listRecords(),
          { reuseBrowserTab: shouldReuseDesktopTab }
        );
      }
      if (effectiveCmd.command === 'open_url' && res.ok) {
        lastDesktopUrl = effectiveCmd.target;
      }
      systemCommandResults.push(res.message);
      appendUatEvent('system', effectiveCmd.command, {
        target: effectiveCmd.target,
        reusedTab: shouldReuseDesktopTab,
        viaExtension: browserBridge.isConnected(),
        ok: res.ok,
        message: res.message,
      });
    }
  }

  if (!dryRun && (affectedWindowIds.length > 0 || windowActions.length > 0)) {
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

  return {
    affectedWindowIds,
    systemCommandResults,
    updatedConfig,
    resolvedActions: [...preparedWindowActions, ...resolvedSystemActions],
  };
}

async function handleAssistantAsk(
  req: AskAssistantRequest,
  cliOpts?: CliExecOptions
): Promise<CliAskResponse> {
  if (!windowManager) {
    throw new Error('Window manager not initialized');
  }
  const isDryRun = Boolean(cliOpts?.dryRunSideEffects);
  const maybeTts = async (
    text: string,
    cfg: AssistantConfig,
    existingAudio?: string,
    existingMime?: string
  ) =>
    isDryRun
      ? {}
      : attachLocalTtsIfNeeded(text, cfg, existingAudio, existingMime);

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
          __dirname,
          config.customVocabulary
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
        } else if (workingReq.continuousListenMode || workingReq.followUpMode) {
          console.log(
            `[BRAGA ${workingReq.followUpMode ? 'FOLLOW-UP' : 'ALWAYS-ON'} STT] transcript=${JSON.stringify(localTranscript || '')}`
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
          // In follow-up window, "thanks / done / that's all / goodbye" ends the window politely
          if (
            workingReq.followUpMode &&
            /^(?:thanks?(?:\s+braga)?|thank\s+you(?:\s+braga)?|cheers|done|that['’]?s\s+all|all\s+good|goodbye|bye|stop|never\s*mind)[.!?,\s]*$/i.test(
              localTranscript.trim()
            )
          ) {
            const spokenReply = 'Anytime. Standing by.';
            const tts = await attachLocalTtsIfNeeded(spokenReply, config);
            return {
              transcript: localTranscript.trim(),
              spokenReply,
              ...tts,
              windows: windowManager.listRecords(),
              affectedWindowIds: [],
              providerUsed: 'demo',
              latencyMs: Date.now() - started,
              endFollowUpWindow: true,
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
        const tts = await maybeTts(spokenReply, config);
        return {
          transcript: workingReq.text.trim(),
          spokenReply,
          ...tts,
          windows: getActiveWindows(isDryRun),
          affectedWindowIds: [],
          providerUsed: 'demo',
          latencyMs: Date.now() - started,
          openHistoryDrawer: true,
          historyCount: conversationHistory.length,
          routeTaken: '1A:history_drawer',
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

      // 1A-2. Persistent Long-Term Memory voice commands (BR-07)
      if (workingReq.text && !workingReq.imageBase64) {
        const cleanTxt = workingReq.text.trim();
        const lowerTxt = cleanTxt.toLowerCase().replace(/[.?!]+$/g, '').trim();

        // "What do you remember about me?" / "Show my memories"
        if (
          /^(?:can\s+you\s+)?(?:please\s+)?(?:what\s+do\s+you\s+remember(?:\s+about\s+me)?|show(?:\s+me)?\s+(?:my\s+)?memor(?:y|ies)|list\s+(?:my\s+)?memor(?:y|ies)|open\s+(?:my\s+)?memor(?:y|ies))$/i.test(
            lowerTxt
          )
        ) {
          const facts = loadMemoryFacts();
          const spokenReply =
            facts.length > 0
              ? `I have ${facts.length} saved memor${facts.length === 1 ? 'y' : 'ies'}, including: ${facts
                  .slice(-3)
                  .map((f) => f.text)
                  .join('; ')}.`
              : "I don't have any saved long-term memories yet. Just say 'Remember that...' anytime.";
          const tts = await maybeTts(spokenReply, config);
          return {
            transcript: cleanTxt,
            spokenReply,
            ...tts,
            windows: getActiveWindows(isDryRun),
            affectedWindowIds: [],
            providerUsed: 'demo',
            latencyMs: Date.now() - started,
            openHistoryDrawer: true,
            openMemoryTab: true,
            historyCount: conversationHistory.length,
            routeTaken: '1A-2:memory_list',
          };
        }

        // "Forget about X" / "Delete memory about X"
        const forgetMatch = cleanTxt
          .replace(/[.?!]+$/g, '')
          .match(
            /^(?:can\s+you\s+)?(?:please\s+)?(?:forget(?:\s+that|\s+about)?|delete\s+(?:the\s+)?memory(?:\s+about|\s+that)?|remove\s+(?:the\s+)?memory(?:\s+about)?)\s+(.+)$/i
          );
        if (forgetMatch && forgetMatch[1].trim().length >= 2) {
          const topic = forgetMatch[1].trim();
          const { removed } = forgetMemoryByTopic(topic);
          const spokenReply =
            removed.length > 0
              ? `Forgotten ${removed.length} saved memor${removed.length === 1 ? 'y' : 'ies'} about "${topic}".`
              : `I didn't find any saved memory matching "${topic}".`;
          pushHistoryTurn('user', cleanTxt);
          pushHistoryTurn('assistant', spokenReply);
          const tts = await maybeTts(spokenReply, config);
          return {
            transcript: cleanTxt,
            spokenReply,
            ...tts,
            windows: getActiveWindows(isDryRun),
            affectedWindowIds: [],
            providerUsed: 'demo',
            latencyMs: Date.now() - started,
            historyCount: conversationHistory.length,
            routeTaken: '1A-2:memory_forget',
          };
        }

        // "Remember that <fact>" or "<fact>. Remember that."
        const rememberPrefix = cleanTxt
          .replace(/[.?!]+$/g, '')
          .match(/^(?:please\s+)?remember(?:\s+that)?\s+(.+)$/i);
        const rememberSuffix = cleanTxt
          .replace(/[.?!]+$/g, '')
          .match(/^(.+?)[.,;!\s]+remember\s+(?:that|this)$/i);
        const candidateFact = (rememberPrefix?.[1] || rememberSuffix?.[1] || '').trim();
        if (
          candidateFact.length >= 4 &&
          !/^(?:to\s+remind|me\s+at|me\s+in)\b/i.test(candidateFact)
        ) {
          const saved = addMemoryFact(candidateFact);
          if (saved) {
            const spokenReply = `Noted — I'll remember that: ${saved.text}.`;
            pushHistoryTurn('user', cleanTxt);
            pushHistoryTurn('assistant', spokenReply);
            const tts = await maybeTts(spokenReply, config);
            if (!isDryRun) {
              appendTranscriptEntry({
                kind: 'exchange',
                transcript: cleanTxt,
                spokenReply,
                providerUsed: 'demo',
                latencyMs: Date.now() - started,
                actionsSummary: [`Saved memory: ${saved.text}`],
              });
            }
            return {
              transcript: cleanTxt,
              spokenReply,
              ...tts,
              windows: getActiveWindows(isDryRun),
              affectedWindowIds: [],
              providerUsed: 'demo',
              latencyMs: Date.now() - started,
              historyCount: conversationHistory.length,
              routeTaken: '1A-2:memory_save',
            };
          }
        }

        // 1A-3. Persistent Named Lists voice commands (BR-20: Shopping / To-Do / Packing)
        const syncListWindow = (list: { id: string; name: string; items: { id: string; text: string; checked?: boolean; isTask?: boolean }[] }) => {
          const activeWins = getActiveWindows(isDryRun);
          const existing = activeWins.find(
            (w) => w.payload.kind === 'notes' && w.payload.listId === list.id
          );
          const payload: InsightPayload = {
            kind: 'notes',
            listId: list.id,
            summary: `Persistent ${list.name} (synced across restarts)`,
            markdownBody: '',
            items: list.items,
          };
          const act: ToolActionInstruction = existing
            ? {
                action: 'update_window',
                windowId: existing.id,
                windowType: 'notes',
                title: list.name,
                payload,
              }
            : {
                action: 'spawn_window',
                windowType: 'notes',
                title: list.name,
                payload,
              };
          return isDryRun
            ? applyVirtualWindowActions([act])
            : windowManager?.applyToolActions([act]) ?? [];
        };

        const addListMatch = cleanTxt
          .replace(/[.?!]+$/g, '')
          .match(
            /^(?:can\s+you\s+)?(?:please\s+)?(?:add|put)\s+(.+?)\s+(?:to|onto|on)\s+(?:my\s+|the\s+)?([a-z0-9\s-]{2,24}?)\s+list$/i
          );
        if (addListMatch) {
          const rawItems = splitListItems(addListMatch[1]);
          const listName = addListMatch[2].trim();
          if (rawItems.length > 0) {
            const { list, added } = addItemsToList(listName, rawItems);
            const affectedWindowIds = syncListWindow(list);
            const spokenReply =
              added.length > 0
                ? `Added ${added.join(', ')} to your ${list.name}.`
                : `Those items are already on your ${list.name}.`;
            pushHistoryTurn('user', cleanTxt);
            pushHistoryTurn('assistant', spokenReply);
            const tts = await maybeTts(spokenReply, config);
            return {
              transcript: cleanTxt,
              spokenReply,
              ...tts,
              windows: getActiveWindows(isDryRun),
              affectedWindowIds,
              providerUsed: 'demo',
              latencyMs: Date.now() - started,
              historyCount: conversationHistory.length,
              routeTaken: '1A-3:list_add',
            };
          }
        }

        const checkOrRemoveListMatch = cleanTxt
          .replace(/[.?!]+$/g, '')
          .match(
            /^(?:can\s+you\s+)?(?:please\s+)?(tick\s+off|check\s+off|cross\s+off|complete|remove|delete)\s+(.+?)\s+(?:from|off|on)\s+(?:my\s+|the\s+)?([a-z0-9\s-]{2,24}?)\s+list$/i
          );
        if (checkOrRemoveListMatch) {
          const verb = checkOrRemoveListMatch[1].toLowerCase();
          const mode: 'check' | 'remove' = /remove|delete/.test(verb) ? 'remove' : 'check';
          const itemQuery = checkOrRemoveListMatch[2].trim();
          const listName = checkOrRemoveListMatch[3].trim();
          const { list, matched } = updateListItemState(listName, itemQuery, mode);
          const affectedWindowIds = list ? syncListWindow(list) : [];
          const spokenReply =
            list && matched.length > 0
              ? `${mode === 'remove' ? 'Removed' : 'Ticked off'} ${matched.join(', ')} on your ${list.name}.`
              : `I couldn't find "${itemQuery}" on your ${listName} list.`;
          const tts = await maybeTts(spokenReply, config);
          return {
            transcript: cleanTxt,
            spokenReply,
            ...tts,
            windows: getActiveWindows(isDryRun),
            affectedWindowIds,
            providerUsed: 'demo',
            latencyMs: Date.now() - started,
            historyCount: conversationHistory.length,
            routeTaken: `1A-3:list_${mode}`,
          };
        }

        const clearListMatch = cleanTxt
          .replace(/[.?!]+$/g, '')
          .match(
            /^(?:can\s+you\s+)?(?:please\s+)?(?:clear|empty)\s+(?:my\s+|the\s+)?([a-z0-9\s-]{2,24}?)\s+list$/i
          );
        if (clearListMatch) {
          const listName = clearListMatch[1].trim();
          const cleared = clearNamedList(listName);
          const affectedWindowIds = cleared ? syncListWindow(cleared) : [];
          const spokenReply = cleared
            ? `Cleared your ${cleared.name}.`
            : `You don't have a ${listName} list saved yet.`;
          const tts = await maybeTts(spokenReply, config);
          return {
            transcript: cleanTxt,
            spokenReply,
            ...tts,
            windows: getActiveWindows(isDryRun),
            affectedWindowIds,
            providerUsed: 'demo',
            latencyMs: Date.now() - started,
            historyCount: conversationHistory.length,
            routeTaken: '1A-3:list_clear',
          };
        }

        const showListMatch = cleanTxt
          .replace(/[.?!]+$/g, '')
          .match(
            /^(?:can\s+you\s+)?(?:please\s+)?(?:show(?:\s+me)?|open|read|what(?:'s|\s+is)\s+on)\s+(?:my\s+|the\s+)?([a-z0-9\s-]{2,24}?)\s+list$/i
          );
        if (showListMatch) {
          const listName = showListMatch[1].trim();
          const existingList = getListByName(listName);
          const list = existingList || {
            id: normaliseListId(listName),
            name: `${listName[0].toUpperCase()}${listName.slice(1)} List`,
            items: [],
          };
          const affectedWindowIds = syncListWindow(list);
          const unchecked = list.items.filter((i) => !i.checked);
          const spokenReply =
            unchecked.length > 0
              ? `Your ${list.name} has ${unchecked.length} item${unchecked.length === 1 ? '' : 's'}: ${unchecked
                  .slice(0, 6)
                  .map((i) => i.text)
                  .join(', ')}.`
              : `Your ${list.name} is currently empty.`;
          const tts = await maybeTts(spokenReply, config);
          return {
            transcript: cleanTxt,
            spokenReply,
            ...tts,
            windows: getActiveWindows(isDryRun),
            affectedWindowIds,
            providerUsed: 'demo',
            latencyMs: Date.now() - started,
            historyCount: conversationHistory.length,
            routeTaken: '1A-3:list_show',
          };
        }
      }

      // 1A-4. Native Edge/Chrome Companion Extension tab & in-page button controls (BR-14)
      const bridgeAvailable =
        browserBridge.isConnected() || Boolean(cliOpts?.simulateBridgeConnected);
      if (
        workingReq.text &&
        !workingReq.imageBase64 &&
        bridgeAvailable &&
        getActiveWindows(isDryRun).filter((w) => w.type === 'web').length === 0
      ) {
        const cleanBridgeTxt = workingReq.text
          .trim()
          .replace(/[.?!]+$/g, '')
          .trim();

        const switchTabMatch = cleanBridgeTxt.match(
          /^(?:(?:ok|okay|now),?\s+)?(?:can\s+you\s+)?(?:please\s+)?(?:open|switch\s+to|go\s+to|show(?:\s+me)?|bring\s+up)\s+(?:the\s+)?(.+?)\s+tab(?:\s+that['’]?s\s+already\s+open)?$/i
        );
        if (switchTabMatch && switchTabMatch[1].trim().length >= 2) {
          const query = switchTabMatch[1].trim();
          const bRes = isDryRun
            ? { ok: true, message: `DRY_RUN: switch_tab -> ${query}` }
            : await browserBridge.sendCommand('switch_tab', { query });
          const spokenReply = bRes?.ok
            ? bRes.message
            : `I couldn't find an open browser tab matching "${query}".`;
          const tts = await maybeTts(spokenReply, config);
          return {
            transcript: cleanBridgeTxt,
            spokenReply,
            ...tts,
            windows: getActiveWindows(isDryRun),
            affectedWindowIds: [],
            systemCommandResults: bRes?.ok ? [bRes.message] : undefined,
            providerUsed: 'demo',
            latencyMs: Date.now() - started,
            historyCount: conversationHistory.length,
            routeTaken: '1A-4:bridge_switch_tab',
          };
        }

        const closeTabMatch = cleanBridgeTxt.match(
          /^(?:(?:ok|okay|now),?\s+)?(?:can\s+you\s+)?(?:please\s+)?close\s+(?:this\s+tab|(?:the\s+)?(.+?)\s+tab)$/i
        );
        if (closeTabMatch) {
          const query = (closeTabMatch[1] || '').trim();
          const bRes = isDryRun
            ? { ok: true, message: `DRY_RUN: close_tab -> ${query || 'active'}` }
            : await browserBridge.sendCommand('close_tab', { query });
          const spokenReply = bRes?.ok
            ? bRes.message
            : 'Could not close that browser tab.';
          const tts = await maybeTts(spokenReply, config);
          return {
            transcript: cleanBridgeTxt,
            spokenReply,
            ...tts,
            windows: getActiveWindows(isDryRun),
            affectedWindowIds: [],
            systemCommandResults: bRes?.ok ? [bRes.message] : undefined,
            providerUsed: 'demo',
            latencyMs: Date.now() - started,
            historyCount: conversationHistory.length,
            routeTaken: '1A-4:bridge_close_tab',
          };
        }

        const clickInEdgeMatch =
          /^(?:(?:ok|okay|now),?\s+)?(?:can\s+you\s+)?(?:please\s+)?(?:play(?:\s+it|\s+this|\s+that|\s+the\s+(?:video|movie|episode|film|show))?|press\s+(?:the\s+)?play(?:\s+button)?|click\s+(?:the\s+)?play(?:\s+button)?|watch\s+(?:it|now|from\s+start)|(?:let['’]?s\s+)?start\s+watching)$/i.test(
            cleanBridgeTxt
          )
            ? 'play'
            : /^(?:(?:ok|okay|now),?\s+)?(?:can\s+you\s+)?(?:please\s+)?(?:pause(?:\s+it|\s+this|\s+the\s+(?:video|movie|episode|film|show))?|click\s+pause)$/i.test(
                  cleanBridgeTxt
                )
              ? 'pause'
              : /\b(?:video|player|movie|episode|show)\b.*\bfull\s*screen\b|\bfull\s*screen\b.*\b(?:video|player|movie|episode|button|option|mode)\b/i.test(
                    cleanBridgeTxt
                  )
                ? 'fullscreen'
                : cleanBridgeTxt.match(
                    /^(?:(?:ok|okay|now),?\s+)?(?:can\s+you\s+)?(?:please\s+)?(?:click|press|tap)\s+(?:the\s+)?([a-z0-9\s'-]{2,32}?)\s+button(?:\s+on\s+(?:the|this)\s+page)?$/i
                  )?.[1];

        if (clickInEdgeMatch) {
          let ok = false;
          let message = '';
          let label = '';
          if (isDryRun) {
            ok = true;
            message = `DRY_RUN: click_element -> ${clickInEdgeMatch.trim()}`;
            label = clickInEdgeMatch.trim();
          } else {
            const bRes = await browserBridge.sendCommand('click_element', {
              target: clickInEdgeMatch.trim(),
            });
            ok = Boolean(bRes?.ok);
            message = bRes?.message || '';
            label = bRes?.label || 'Video Full Screen';
            // For video fullscreen, also send a real hardware 'F' key to Edge so Chromium userActivation allows fullscreen
            if (clickInEdgeMatch === 'fullscreen') {
              const keyRes = await executeSafeSystemCommand({
                command: 'media_control',
                target: 'video_fullscreen',
                label: 'Video Full Screen',
              });
              if (keyRes.ok) {
                ok = true;
                message = 'Toggled video full-screen mode.';
              }
            }
          }
          if (ok) {
            const spokenReply =
              clickInEdgeMatch === 'play'
                ? 'Playing now.'
                : clickInEdgeMatch === 'pause'
                  ? 'Paused.'
                  : clickInEdgeMatch === 'fullscreen'
                    ? 'Toggling full-screen video.'
                    : message;
            const tts = await maybeTts(spokenReply, config);
            if (!isDryRun) {
              appendUatEvent('system', 'browser_bridge_click', {
                target: clickInEdgeMatch,
                label,
                ok: true,
              });
            }
            return {
              transcript: cleanBridgeTxt,
              spokenReply,
              ...tts,
              windows: getActiveWindows(isDryRun),
              affectedWindowIds: [],
              systemCommandResults: [message],
              providerUsed: 'demo',
              latencyMs: Date.now() - started,
              historyCount: conversationHistory.length,
              routeTaken: `1A-4:bridge_click:${clickInEdgeMatch.trim()}`,
            };
          }
        }
      }

      // 1B. Live local hardware/weather/market/calendar/email tools (BL-06, BL-08, BL-17)
      if (workingReq.text && !workingReq.imageBase64) {
        const liveResult = await tryHandleLiveToolQuery(workingReq.text, config);
        if (liveResult) {
          pendingProposal = null;
          const currentWins = getActiveWindows(isDryRun);
          const finalActions = resolveWebWindowReuse(
            liveResult.actions,
            currentWins,
            liveResult.transcript
          );
          const { affectedWindowIds, systemCommandResults, updatedConfig, resolvedActions } =
            await enactToolActions(finalActions, { dryRun: isDryRun });
          pushHistoryTurn('user', liveResult.transcript);
          pushHistoryTurn('assistant', liveResult.spokenReply);
          const effectiveCfg = updatedConfig ?? config;
          const tts = await maybeTts(liveResult.spokenReply, effectiveCfg);
          const totalLatencyMs = Date.now() - started;
          if (!isDryRun) {
            appendTranscriptEntry({
              kind: 'exchange',
              transcript: liveResult.transcript,
              spokenReply: liveResult.spokenReply,
              providerUsed: config.provider,
              latencyMs: totalLatencyMs,
              actionsSummary: finalActions.map(describeToolAction),
            });
          }
          return {
            transcript: liveResult.transcript,
            spokenReply: liveResult.spokenReply,
            ...tts,
            windows: getActiveWindows(isDryRun),
            affectedWindowIds,
            systemCommandResults:
              systemCommandResults.length > 0 ? systemCommandResults : undefined,
            resolvedActions,
            lastDesktopUrl,
            lastDesktopPortal,
            updatedConfig,
            providerUsed: config.provider,
            latencyMs: totalLatencyMs,
            historyCount: conversationHistory.length,
            routeTaken: '1B:live_tool',
          };
        }
      }

      // 1C. Follow-up episode or show request right after opening a desktop streaming portal (reuses active Chrome tab!)
      const isPortalRecent =
        Boolean(lastDesktopPortal) &&
        Date.now() - lastDesktopPortalUpdatedAt <= PORTAL_FOLLOWUP_TTL_MS;
      const isNonPortalFileOrSysCmd =
        /\b(?:downloads|documents|desktop|pictures|music|videos|folder|pdf|screenshot|clipboard|calculator|notepad|settings|task\s+manager|vscode|terminal|powershell|spotify)\b/i.test(
          workingReq.text || ''
        );
      if (
        workingReq.text &&
        !workingReq.imageBase64 &&
        lastDesktopPortal &&
        isPortalRecent &&
        !isNonPortalFileOrSysCmd &&
        getActiveWindows(isDryRun).filter((w) => w.type === 'web').length === 0
      ) {
        const wantsNewTab = /\bnew\s+tab\b/i.test(workingReq.text);

        // Episode selector on an open BBC iPlayer series/episode page (e.g. "Series 1, episode 1", "Play the first episode", "Episode 2")
        if (
          lastDesktopPortal === 'iplayer' &&
          lastDesktopUrl &&
          /\/iplayer\/episodes?\//i.test(lastDesktopUrl)
        ) {
          const epMatch =
            workingReq.text
              .toLowerCase()
              .match(
                /\bepisode\s+(one|two|three|four|five|six|seven|eight|nine|ten|\d{1,2})\b/i
              ) ||
            workingReq.text
              .toLowerCase()
              .match(
                /\b(?:the\s+)?(first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th|sixth|6th|seventh|7th|eighth|8th|ninth|9th|tenth|10th|latest)\s+(?:episode|one)\b/i
              );
          if (epMatch) {
            const wordToNum: Record<string, number> = {
              one: 1,
              first: 1,
              '1st': 1,
              latest: 1,
              two: 2,
              second: 2,
              '2nd': 2,
              three: 3,
              third: 3,
              '3rd': 3,
              four: 4,
              fourth: 4,
              '4th': 4,
              five: 5,
              fifth: 5,
              '5th': 5,
              six: 6,
              sixth: 6,
              '6th': 6,
              seven: 7,
              seventh: 7,
              '7th': 7,
              eight: 8,
              eighth: 8,
              '8th': 8,
              nine: 9,
              ninth: 9,
              '9th': 9,
              ten: 10,
              tenth: 10,
              '10th': 10,
            };
            const rawNum = epMatch[1].toLowerCase();
            const epNum = wordToNum[rawNum] ?? Number(rawNum);
            const episodeUrl = await resolveIplayerEpisodeUrl(lastDesktopUrl, epNum);
            if (episodeUrl) {
              const wantsAutoPlay = /\b(play|watch)\b/i.test(workingReq.text);
              const spokenReply =
                wantsAutoPlay && bridgeAvailable
                  ? `Opening and playing episode ${epNum}.`
                  : `Opening episode ${epNum}.`;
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
              const { affectedWindowIds, systemCommandResults, resolvedActions } =
                await enactToolActions(acts, {
                  wantsNewTab,
                  autoPlay: wantsAutoPlay,
                  dryRun: isDryRun,
                });
              pushHistoryTurn('user', workingReq.text.trim());
              pushHistoryTurn('assistant', spokenReply);
              const tts = await maybeTts(spokenReply, config);
              const totalLatencyMs = Date.now() - started;
              if (!isDryRun) {
                appendTranscriptEntry({
                  kind: 'exchange',
                  transcript: workingReq.text.trim(),
                  spokenReply,
                  providerUsed: 'demo',
                  latencyMs: totalLatencyMs,
                  actionsSummary: acts.map(describeToolAction),
                });
              }
              return {
                transcript: workingReq.text.trim(),
                spokenReply,
                ...tts,
                windows: getActiveWindows(isDryRun),
                affectedWindowIds,
                systemCommandResults,
                resolvedActions,
                lastDesktopUrl,
                lastDesktopPortal,
                providerUsed: 'demo',
                latencyMs: totalLatencyMs,
                historyCount: conversationHistory.length,
                routeTaken: '1C:iplayer_episode',
              };
            }
          }
        }

        const portalShowMatch = workingReq.text
          .trim()
          .replace(/[.?!]+$/g, '')
          .match(
            /^(?:(?:ok|okay|yes|yeah|no),?\s+)?(?:can\s+you\s+|could\s+you\s+)?(?:please\s+)?(?:open(?:\s+up)?|play|watch|find|put\s+on|stick\s+on)[,\s]+(.+)$/i
          );
        if (portalShowMatch) {
          const candidateShow = portalShowMatch[1]
            .replace(/[,]+/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
          const isOtherDomainOrCommand =
            /^(?:the\s+|my\s+|a\s+)?(?:full\s*screen|maximised?|maximized?|webcam|camera|telemetry|pc\s+telemetry|calculator|chrome|edge|browser|notepad|spotify|vscode|vs\s+code|terminal|powershell|settings|task\s+manager|explorer|downloads|documents|desktop|pictures|music|videos|bbc\s+(?:news|sport|business|weather|i\s*player|a\s+player)|i\s*player|a\s+player|eye\s*player|eyepower|netflix|disney|prime|youtube|gmail|outlook|calendar|timer|stopwatch|notes|history|transcription|home\s*page|(?:first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th|latest|next|previous)\s+episode|episode\s+(?:one|two|three|four|five|\d+))/i.test(
              candidateShow
            ) ||
            /\b(on\s+spotify|on\s+youtube|in\s+a\s+new\s+window|folder|screenshot|clipboard|on\s+(?:bbc\s+)?(?:i\s*player|netflix|prime|channel\s*4|itvx))\b/i.test(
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
              const { affectedWindowIds, systemCommandResults, resolvedActions } =
                await enactToolActions(acts, { wantsNewTab, dryRun: isDryRun });
              pushHistoryTurn('user', workingReq.text.trim());
              pushHistoryTurn('assistant', spokenReply);
              const tts = await maybeTts(spokenReply, config);
              const totalLatencyMs = Date.now() - started;
              if (!isDryRun) {
                appendTranscriptEntry({
                  kind: 'exchange',
                  transcript: workingReq.text.trim(),
                  spokenReply,
                  providerUsed: 'demo',
                  latencyMs: totalLatencyMs,
                  actionsSummary: acts.map(describeToolAction),
                });
              }
              return {
                transcript: workingReq.text.trim(),
                spokenReply,
                ...tts,
                windows: getActiveWindows(isDryRun),
                affectedWindowIds,
                systemCommandResults,
                resolvedActions,
                lastDesktopUrl,
                lastDesktopPortal,
                providerUsed: 'demo',
                latencyMs: totalLatencyMs,
                historyCount: conversationHistory.length,
                routeTaken: '1C:portal_show',
              };
            }
          }
        }
      }

      // 2. Auto-attach screen capture if Stevie explicitly asks Braga to look at his screen
      let enrichedReq = workingReq;
      if (
        !isDryRun &&
        !workingReq.imageBase64 &&
        workingReq.text &&
        shouldCaptureScreenForQuery(workingReq.text)
      ) {
        const snap = await capturePrimaryScreen();
        if (snap) {
          enrichedReq = {
            ...workingReq,
            imageBase64: snap.imageBase64,
            imageMimeType: snap.imageMimeType,
          };
        }
      }

      const currentWindows = getActiveWindows(isDryRun);
      const longTermMemories = loadMemoryFacts();
      const result = await processAssistantQuery(
        enrichedReq,
        currentWindows,
        config,
        conversationHistory,
        longTermMemories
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
            conversationHistory,
            longTermMemories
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

      // 6. Enact immediately (parallelise tool enactment with TTS when reply text won't be rewritten)
      pendingProposal = null;
      const rawIntentText = result.transcript || workingReq.text || '';
      const wantsNewTab = /\bnew\s+tab\b/i.test(rawIntentText);
      const wantsFullScreen = /\b(full\s*screen|maximised?|maximized?)\b/i.test(rawIntentText);
      const mayRewriteReply =
        !isDryRun &&
        result.actions.some(
          (a) =>
            a.action === 'system_command' &&
            (a.systemCommand?.command === 'read_clipboard' ||
              a.systemCommand?.command === 'find_files' ||
              a.systemCommand?.command === 'export_window' ||
              a.systemCommand?.command === 'save_screenshot' ||
              a.systemCommand?.command === 'update_config')
        );

      const enactPromise = enactToolActions(result.actions, {
        wantsNewTab,
        wantsFullScreen,
        dryRun: isDryRun,
      });
      const eagerTtsPromise = mayRewriteReply
        ? null
        : maybeTts(
            result.spokenReply,
            config,
            result.ttsAudioBase64,
            result.ttsMimeType
          );

      const { affectedWindowIds, systemCommandResults, updatedConfig, resolvedActions } =
        await enactPromise;

      let finalSpokenReply = result.spokenReply;

      // Enrich spoken reply for clipboard read/summarise/grammar (BL-13)
      const clipAct = result.actions.find(
        (a) => a.action === 'system_command' && a.systemCommand?.command === 'read_clipboard'
      );
      if (clipAct?.systemCommand && !isDryRun) {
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
        !isDryRun &&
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
      const tts = eagerTtsPromise
        ? await eagerTtsPromise
        : await maybeTts(
            finalSpokenReply,
            effectiveConfig,
            result.ttsAudioBase64,
            result.ttsMimeType
          );

      const totalLatencyMs = Date.now() - started;
      if (result.transcript && !isDryRun) {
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
        windows: getActiveWindows(isDryRun),
        affectedWindowIds,
        systemCommandResults:
          systemCommandResults.length > 0 ? systemCommandResults : undefined,
        resolvedActions,
        lastDesktopUrl,
        lastDesktopPortal,
        updatedConfig,
        providerUsed: result.providerUsed,
        latencyMs: totalLatencyMs,
        error: result.error,
        groundingSources: result.groundingSources,
        historyCount: conversationHistory.length,
        routeTaken: `6:orchestrator:${result.providerUsed}`,
      };
}

function registerIpcHandlers(): void {
  ipcMain.handle(
    'assistant:ask',
    async (_event, req: AskAssistantRequest): Promise<AskAssistantResponse> =>
      handleAssistantAsk(req)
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

  ipcMain.handle('memory:list', () => loadMemoryFacts());

  ipcMain.handle(
    'memory:add',
    (_event, args: { text: string; category?: MemoryCategory }) =>
      addMemoryFact(args.text, args.category)
  );

  ipcMain.handle('memory:delete', (_event, id: string) =>
    deleteMemoryFactById(id)
  );

  ipcMain.handle('memory:clear', () => {
    clearMemoryFacts();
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
    ) => {
      const updated =
        windowManager?.updateWindow(args.id, args.payload, args.title) ?? null;
      if (updated && updated.payload.kind === 'notes' && updated.payload.listId) {
        syncListItemsFromNotes(
          updated.payload.listId,
          updated.title,
          updated.payload.items
        );
      }
      return updated;
    }
  );

  ipcMain.handle(
    'windows:action',
    (_event, args: { action: SingleWindowAction; id: string }) =>
      windowManager?.performWindowAction(args.action, args.id) ?? []
  );

  ipcMain.handle('windows:arrange', (_event, mode: ArrangeMode) =>
    windowManager?.arrangeWindows(mode) ?? []
  );

  ipcMain.handle('config:get', () => sanitizeConfigForRenderer(loadConfig()));

  ipcMain.handle('config:save', (_event, partial: Partial<AssistantConfig>) => {
    const prev = loadConfig();
    const cleanedPartial: Partial<AssistantConfig> = { ...partial };
    if (cleanedPartial.geminiApiKey === MASKED_KEY_SENTINEL) {
      delete cleanedPartial.geminiApiKey;
    }
    if (cleanedPartial.openaiApiKey === MASKED_KEY_SENTINEL) {
      delete cleanedPartial.openaiApiKey;
    }
    const updated = saveConfig(cleanedPartial);
    if (updated.alwaysOnTopHub !== prev.alwaysOnTopHub) {
      windowManager?.setHubAlwaysOnTop(updated.alwaysOnTopHub);
    }
    if (updated.globalShortcut !== prev.globalShortcut) {
      bindGlobalShortcut(updated.globalShortcut);
    }
    return sanitizeConfigForRenderer(updated);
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
    // Deny arbitrary popup windows from both webviews and app windows; open safe external URLs in desktop browser
    contents.setWindowOpenHandler(({ url }) => {
      const safe = isSafeHttpUrl(url);
      if (safe) {
        void shell.openExternal(safe);
      }
      return { action: 'deny' };
    });

    if (contents.getType() !== 'webview') {
      contents.on('will-attach-webview', (_ev, webPreferences) => {
        delete webPreferences.preload;
        webPreferences.nodeIntegration = false;
        webPreferences.contextIsolation = true;
        webPreferences.sandbox = true;
      });
      return;
    }

    const pendingTimers = new Set<NodeJS.Timeout>();
    const clearTimers = () => {
      for (const t of pendingTimers) clearTimeout(t);
      pendingTimers.clear();
    };

    const runSubframeCleanup = () => {
      if (contents.isDestroyed()) return;
      // Only sweep nested subframes here; WebWindowView already cleans the main frame
      const frames = (contents.mainFrame?.framesInSubtree || []).filter(
        (f) => f !== contents.mainFrame
      );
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
              frame: 'subframe',
            });
          })
          .catch(() => {});
      }
    };

    contents.on('did-start-navigation', () => clearTimers());
    contents.on('destroyed', () => clearTimers());
    contents.on('did-finish-load', () => {
      clearTimers();
      for (const delay of [300, 1500, 3500]) {
        const t = setTimeout(() => {
          pendingTimers.delete(t);
          runSubframeCleanup();
        }, delay);
        pendingTimers.add(t);
      }
    });
  });

  app.whenReady().then(() => {
    // Use a standard desktop Chrome User-Agent so embedded webviews aren't rejected as Electron bots
    session.defaultSession.setUserAgent(DESKTOP_CHROME_UA);

    // Explicitly isolate and deny all permissions inside the webview partition
    const webviewSession = session.fromPartition('persist:braga-webview');
    webviewSession.setUserAgent(DESKTOP_CHROME_UA);
    webviewSession.setPermissionRequestHandler((_wc, _permission, callback) => {
      callback(false);
    });

    // Only grant media access to Braga's own local HUD / Webcam app windows (never external websites or webviews)
    session.defaultSession.setPermissionRequestHandler(
      (webContents, permission, callback, details) => {
        if (
          permission === 'media' &&
          webContents.getType() === 'window' &&
          isBragaAppOrigin(details?.requestingUrl || webContents.getURL())
        ) {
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
    // Start the local 127.0.0.1:17420 bridge for the optional Braga Edge/Chrome companion extension.
    // Only expose the /cli automation endpoint in dev/unpackaged mode or when explicitly opted in via BRAGA_ENABLE_CLI=1.
    if (!app.isPackaged || process.env.BRAGA_ENABLE_CLI === '1') {
      browserBridge.setCliHandler(async (body) => {
        const action = String(body.action || 'ask').toLowerCase();
        if (action === 'status') {
          return {
            ok: true,
            bridgeConnected: browserBridge.isConnected(),
            browser: browserBridge.getBrowserName(),
            tabCount: browserBridge.getTabs().length,
            lastDesktopPortal,
            lastDesktopUrl,
            openWindowsCount: windowManager?.listRecords().length ?? 0,
            virtualWindowsCount: cliVirtualStore.count(),
            memoryCount: loadMemoryFacts().length,
          };
        }
        if (action === 'reset') {
          conversationHistory = [];
          pendingProposal = null;
          lastDesktopPortal =
            typeof body.lastDesktopPortal === 'string'
              ? (body.lastDesktopPortal as typeof lastDesktopPortal)
              : null;
          lastDesktopPortalUpdatedAt = lastDesktopPortal ? Date.now() : 0;
          lastDesktopUrl =
            typeof body.lastDesktopUrl === 'string' ? body.lastDesktopUrl : null;
          cliVirtualStore.reset(
            Array.isArray(body.seedWindows)
              ? (body.seedWindows as InsightWindowRecord[])
              : []
          );
          return {
            ok: true,
            virtualWindowsCount: cliVirtualStore.count(),
            lastDesktopPortal,
            lastDesktopUrl,
          };
        }
        if (action === 'cleanup_test_data') {
          const memoryTopics = Array.isArray(body.memoryTopics)
            ? (body.memoryTopics as string[])
            : [];
          const listNames = Array.isArray(body.listNames)
            ? (body.listNames as string[])
            : [];
          let removedMemories = 0;
          for (const topic of memoryTopics) {
            removedMemories += forgetMemoryByTopic(topic).removed.length;
          }
          let clearedLists = 0;
          for (const name of listNames) {
            if (clearNamedList(name)) clearedLists += 1;
          }
          cliVirtualStore.clear();
          conversationHistory = [];
          pendingProposal = null;
          lastDesktopPortal = null;
          lastDesktopPortalUpdatedAt = 0;
          lastDesktopUrl = null;
          return { ok: true, removedMemories, clearedLists };
        }
        if (action === 'ask') {
          const text = String(body.text || '').trim();
          if (!text) {
            return { ok: false, error: 'Missing "text" field' };
          }
          const dryRun = body.dryRunSideEffects !== false;
          if (dryRun) {
            cliVirtualStore.ensureActive();
          }
          const res = await handleAssistantAsk(
            { text, skipConfirmation: true },
            {
              dryRunSideEffects: dryRun,
              simulateBridgeConnected: Boolean(body.simulateBridgeConnected),
            }
          );
          return { ok: true, ...res };
        }
        return { ok: false, error: `Unknown CLI action: ${action}` };
      });
    }

    void browserBridge.start().catch((err) => {
      console.warn('Browser bridge could not bind port 17420:', err);
    });

    app.on('activate', () => {
      windowManager?.createOrFocusHub(loadConfig().alwaysOnTopHub);
    });
  });

  app.on('before-quit', () => {
    windowManager?.setQuitting(true);
    globalShortcut.unregisterAll();
    stopWhisperServer();
    browserBridge.stop();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
