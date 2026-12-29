import type {
  ArrangeMode,
  AskAssistantRequest,
  AskAssistantResponse,
  AssistantConfig,
  ConversationTurn,
  InsightPayload,
  InsightWindowRecord,
  InsightWindowType,
  PendingActionProposal,
  SingleWindowAction,
  SystemTelemetrySnapshot,
  ToolActionInstruction,
  TranscriptLogEntry,
  VoxDeskAPI,
  WindowBounds,
} from '../types/assistant';
import {
  describeToolAction,
  fetchLmStudioModels,
  matchConfirmationIntent,
  normalizePayload,
  processAssistantQuery,
  resolveWebWindowReuse,
} from './aiOrchestrator';

const STORAGE_CONFIG_KEY = 'voxdesk.browser.config.v1';
const STORAGE_HISTORY_KEY = 'voxdesk.browser.history.v1';

const DEFAULT_BROWSER_CONFIG: AssistantConfig = {
  provider: 'gemini',
  geminiApiKey: '',
  geminiModel: 'gemini-3.5-flash-lite',
  openaiApiKey: '',
  openaiModel: 'gpt-4o-mini',
  lmStudioBaseUrl: 'http://localhost:1234/v1',
  lmStudioModel: '',
  voiceOutputEnabled: true,
  voiceProfile: 'scottish-local',
  handsFreeVad: true,
  confirmBeforeEnact: false,
  webSearchEnabled: false,
  wakeWordEnabled: false,
  alwaysListeningMode: false,
  speechRate: 1.25,
  globalShortcut: 'Alt+Space',
  alwaysOnTopHub: true,
};

function createBrowserPreviewBridge(): VoxDeskAPI {
  let windows: InsightWindowRecord[] = [];
  let conversationHistory: ConversationTurn[] = [];
  let pendingProposal: PendingActionProposal | null = null;
  const listListeners = new Set<(list: InsightWindowRecord[]) => void>();
  const singleListeners = new Set<(win: InsightWindowRecord) => void>();
  const hotkeyListeners = new Set<() => void>();

  const loadBrowserHistory = (): TranscriptLogEntry[] => {
    try {
      const raw = localStorage.getItem(STORAGE_HISTORY_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as TranscriptLogEntry[];
      return Array.isArray(parsed) ? parsed.slice(-200) : [];
    } catch {
      return [];
    }
  };

  let transcriptLog: TranscriptLogEntry[] = loadBrowserHistory();

  const appendBrowserLog = (entry: Omit<TranscriptLogEntry, 'id' | 'timestamp'>) => {
    const next: TranscriptLogEntry = {
      id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: Date.now(),
      ...entry,
    };
    transcriptLog = [...transcriptLog, next].slice(-200);
    try {
      localStorage.setItem(STORAGE_HISTORY_KEY, JSON.stringify(transcriptLog));
    } catch {
      // Ignore storage quota errors
    }
  };

  const loadBrowserConfig = (): AssistantConfig => {
    try {
      const raw = localStorage.getItem(STORAGE_CONFIG_KEY);
      if (!raw) return { ...DEFAULT_BROWSER_CONFIG };
      const parsed = JSON.parse(raw) as Partial<AssistantConfig>;
      if (parsed.geminiModel === 'gemini-2.5-flash') {
        parsed.geminiModel = DEFAULT_BROWSER_CONFIG.geminiModel;
      }
      return { ...DEFAULT_BROWSER_CONFIG, ...parsed };
    } catch {
      return { ...DEFAULT_BROWSER_CONFIG };
    }
  };

  let config = loadBrowserConfig();

  // Global Alt+Space listener inside browser preview stage
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', (e) => {
      if (e.altKey && e.code === 'Space') {
        e.preventDefault();
        hotkeyListeners.forEach((cb) => cb());
      }
    });
  }

  const emitList = () => {
    const copy = [...windows].sort((a, b) => a.createdAt - b.createdAt);
    listListeners.forEach((cb) => cb(copy));
  };

  const getStageSize = () => {
    if (typeof window === 'undefined') return { width: 1280, height: 440 };
    // Reserve top HUD header (60px) + expanded bottom console with reply & MATRIX bar (222px)
    const maxSafeHeight = Math.max(260, window.innerHeight - 282);
    const stageEl = document.querySelector('.desktop-stage');
    if (stageEl) {
      const rect = stageEl.getBoundingClientRect();
      if (rect.width > 300 && rect.height > 200) {
        return {
          width: rect.width,
          height: Math.min(rect.height, maxSafeHeight),
        };
      }
    }
    return {
      width: Math.max(800, window.innerWidth),
      height: maxSafeHeight,
    };
  };

  const defaultDims = (type: InsightWindowType) => {
    switch (type) {
      case 'chart':
        return { width: 520, height: 420 };
      case 'research':
        return { width: 520, height: 430 };
      case 'code':
        return { width: 540, height: 420 };
      case 'notes':
        return { width: 440, height: 410 };
      case 'webcam':
        return { width: 540, height: 430 };
      case 'web':
        return { width: 640, height: 480 };
      case 'telemetry':
        return { width: 520, height: 440 };
      case 'timer':
        return { width: 420, height: 390 };
    }
  };

  const arrange = (mode: ArrangeMode): InsightWindowRecord[] => {
    if (mode === 'closeAll') {
      windows = [];
      emitList();
      return [];
    }
    if (mode === 'minimizeAll') {
      windows = windows.map((w) => ({ ...w, minimized: true }));
      emitList();
      return [...windows];
    }

    const stage = getStageSize();
    const gap = 12;

    if (mode === 'cascade') {
      windows = windows.map((w, idx) => {
        const dims = defaultDims(w.type);
        return {
          ...w,
          minimized: false,
          bounds: {
            x: 24 + idx * 32,
            y: 14 + idx * 26,
            width: Math.min(dims.width, stage.width - 60),
            height: Math.min(dims.height, stage.height - 28),
          },
        };
      });
      emitList();
      return [...windows];
    }

    // Tile cleanly within exact stage bounds without vertical row overlap
    const count = windows.length;
    if (count === 0) return [];
    const cols = count === 1 ? 1 : count <= 4 ? 2 : 3;
    const rows = Math.ceil(count / cols);
    const cellW = Math.floor((stage.width - gap * (cols + 1)) / cols);
    const cellH = Math.floor((stage.height - gap * (rows + 1)) / rows);

    windows = windows.map((w, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const bounds: WindowBounds = {
        x: gap + col * (cellW + gap),
        y: gap + row * (cellH + gap),
        width: Math.max(280, Math.min(cellW, 780)),
        height: Math.max(185, cellH),
      };
      return { ...w, minimized: false, bounds };
    });

    emitList();
    return [...windows];
  };

  const applyActions = (actions: ToolActionInstruction[]): string[] => {
    const affected: string[] = [];
    let spawned = 0;

    for (const act of actions) {
      if (act.action === 'spawn_window' && act.windowType) {
        const id = `win-${Math.random().toString(36).slice(2, 9)}`;
        const dims = defaultDims(act.windowType);
        const offset = (windows.length % 5) * 28;
        const now = Date.now();
        const record: InsightWindowRecord = {
          id,
          type: act.windowType,
          title: act.title || `BRAGA // ${act.windowType.toUpperCase()}`,
          createdAt: now,
          updatedAt: now,
          pinned: true,
          minimized: false,
          bounds: {
            x: 24 + offset,
            y: 18 + offset,
            width: dims.width,
            height: dims.height,
          },
          payload: normalizePayload(act.windowType, act.payload),
        };
        windows = [...windows, record];
        affected.push(id);
        spawned += 1;
      } else if (act.action === 'update_window' && act.windowId && act.payload) {
        windows = windows.map((w) => {
          if (w.id !== act.windowId) return w;
          const updated: InsightWindowRecord = {
            ...w,
            title: act.title || w.title,
            payload: act.payload!,
            minimized: false,
            updatedAt: Date.now(),
          };
          singleListeners.forEach((cb) => cb(updated));
          affected.push(updated.id);
          return updated;
        });
      } else if (act.action === 'close_window' && act.windowId) {
        windows = windows.filter((w) => w.id !== act.windowId);
        affected.push(act.windowId);
      } else if (act.action === 'resize_window' && act.windowId && act.resize) {
        const stage = getStageSize();
        windows = windows.map((w) => {
          if (w.id !== act.windowId) return w;
          const cur = w.bounds ?? { x: 24, y: 18, ...defaultDims(w.type) };
          const scale = act.resize?.scale ?? 1;
          const nextW =
            act.resize?.preset === 'maximize'
              ? stage.width - 24
              : Math.min(stage.width - 24, Math.max(320, Math.round(cur.width * scale)));
          const nextH =
            act.resize?.preset === 'maximize'
              ? stage.height - 20
              : Math.min(stage.height - 20, Math.max(240, Math.round(cur.height * scale)));
          const updated: InsightWindowRecord = {
            ...w,
            minimized: false,
            bounds: { ...cur, width: nextW, height: nextH },
            updatedAt: Date.now(),
          };
          singleListeners.forEach((cb) => cb(updated));
          affected.push(updated.id);
          return updated;
        });
      } else if (act.action === 'position_window' && act.windowId && act.position) {
        const stage = getStageSize();
        const gap = 12;
        const usableW = Math.max(400, stage.width - gap * 2);
        const usableH = Math.max(240, stage.height - gap * 2);
        const halfW = Math.floor((usableW - gap) / 2);
        const halfH = Math.floor((usableH - gap) / 2);
        const thirdW = Math.floor((usableW - gap * 2) / 3);
        const twoThirdW = usableW - thirdW - gap;
        windows = windows.map((w) => {
          if (w.id !== act.windowId) return w;
          const cur = w.bounds ?? { x: gap, y: gap, ...defaultDims(w.type) };
          const zone = act.position?.zone;
          let bounds: WindowBounds = cur;
          if (zone === 'left-half') bounds = { x: gap, y: gap, width: halfW, height: usableH };
          else if (zone === 'right-half') bounds = { x: gap + halfW + gap, y: gap, width: halfW, height: usableH };
          else if (zone === 'top-half') bounds = { x: gap, y: gap, width: usableW, height: halfH };
          else if (zone === 'bottom-half') bounds = { x: gap, y: gap + halfH + gap, width: usableW, height: halfH };
          else if (zone === 'top-left') bounds = { x: gap, y: gap, width: halfW, height: halfH };
          else if (zone === 'top-right') bounds = { x: gap + halfW + gap, y: gap, width: halfW, height: halfH };
          else if (zone === 'bottom-left') bounds = { x: gap, y: gap + halfH + gap, width: halfW, height: halfH };
          else if (zone === 'bottom-right') bounds = { x: gap + halfW + gap, y: gap + halfH + gap, width: halfW, height: halfH };
          else if (zone === 'left-third') bounds = { x: gap, y: gap, width: thirdW, height: usableH };
          else if (zone === 'centre-third') bounds = { x: gap + thirdW + gap, y: gap, width: thirdW, height: usableH };
          else if (zone === 'right-third') bounds = { x: gap + (thirdW + gap) * 2, y: gap, width: thirdW, height: usableH };
          else if (zone === 'left-two-thirds') bounds = { x: gap, y: gap, width: twoThirdW, height: usableH };
          else if (zone === 'right-two-thirds') bounds = { x: gap + thirdW + gap, y: gap, width: twoThirdW, height: usableH };
          else if (zone === 'maximize') bounds = { x: gap, y: gap, width: usableW, height: usableH };
          else if (zone === 'centre') {
            bounds = {
              x: gap + Math.floor((usableW - cur.width) / 2),
              y: gap + Math.floor((usableH - cur.height) / 2),
              width: cur.width,
              height: cur.height,
            };
          } else if (zone?.startsWith('pip-')) {
            const pipW = 360;
            const pipH = 220;
            bounds = {
              x: zone.includes('right') ? gap + usableW - pipW : gap,
              y: zone.includes('bottom') ? gap + usableH - pipH : gap,
              width: pipW,
              height: pipH,
            };
          } else {
            bounds = {
              ...cur,
              x: Math.max(gap, cur.x + (act.position?.nudgeX ?? 0)),
              y: Math.max(gap, cur.y + (act.position?.nudgeY ?? 0)),
            };
          }
          const updated: InsightWindowRecord = {
            ...w,
            pinned:
              typeof act.position?.pinned === 'boolean'
                ? act.position.pinned
                : w.pinned,
            minimized: false,
            bounds,
            updatedAt: Date.now(),
          };
          singleListeners.forEach((cb) => cb(updated));
          affected.push(updated.id);
          return updated;
        });
      } else if (act.action === 'arrange_windows' && act.arrangeMode) {
        arrange(act.arrangeMode);
      }
    }

    if (spawned >= 1) {
      arrange('tile');
    } else {
      emitList();
    }
    return affected;
  };

  return {
    isElectron: false,
    platform: 'browser-preview',

    ask: async (req: AskAssistantRequest): Promise<AskAssistantResponse> => {
      const started = Date.now();

      if (pendingProposal && req.text && !req.audioBase64) {
        const intent = matchConfirmationIntent(req.text);
        if (intent === 'confirm') {
          const prop = pendingProposal;
          pendingProposal = null;
          const affectedWindowIds = applyActions(prop.actions);
          return {
            transcript: req.text,
            spokenReply: `Done, Stevie. ${prop.descriptions[0]}.`,
            windows: [...windows],
            affectedWindowIds,
            providerUsed: config.provider,
            latencyMs: Date.now() - started,
            historyCount: conversationHistory.length,
          };
        }
        if (intent === 'cancel') {
          pendingProposal = null;
          return {
            transcript: req.text,
            spokenReply: 'Cancelled, Stevie.',
            windows: [...windows],
            affectedWindowIds: [],
            providerUsed: config.provider,
            latencyMs: Date.now() - started,
            historyCount: conversationHistory.length,
          };
        }
      }

      const result = await processAssistantQuery(
        req,
        windows,
        config,
        conversationHistory
      );

      if (result.ignored) {
        return {
          transcript: '',
          spokenReply: '',
          windows: [...windows],
          affectedWindowIds: [],
          providerUsed: result.providerUsed,
          latencyMs: Date.now() - started,
          ignored: true,
          historyCount: conversationHistory.length,
        };
      }

      if (result.transcript && !result.error) {
        conversationHistory = [
          ...conversationHistory,
          {
            id: `turn-${Date.now()}-u`,
            role: 'user' as const,
            text: result.transcript,
            timestamp: Date.now(),
          },
        ].slice(-16);
      }

      result.actions = resolveWebWindowReuse(
        result.actions,
        windows,
        result.transcript || req.text || ''
      );

      if (
        result.actions.length > 0 &&
        !req.skipConfirmation &&
        config.confirmBeforeEnact
      ) {
        const descriptions = result.actions.map(describeToolAction);
        const proposal: PendingActionProposal = {
          id: `prop-${Math.random().toString(36).slice(2, 9)}`,
          transcript: result.transcript,
          summary: descriptions.join(', '),
          actions: result.actions,
          descriptions,
        };
        pendingProposal = proposal;
        return {
          transcript: result.transcript,
          spokenReply: `Ready to ${descriptions[0].toLowerCase()} — shall I go ahead, Stevie?`,
          windows: [...windows],
          affectedWindowIds: [],
          providerUsed: result.providerUsed,
          latencyMs: Date.now() - started,
          awaitingConfirmation: true,
          pendingProposal: proposal,
          groundingSources: result.groundingSources,
          historyCount: conversationHistory.length,
        };
      }

      pendingProposal = null;
      const affectedWindowIds = applyActions(result.actions);
      if (result.spokenReply && !result.error) {
        conversationHistory = [
          ...conversationHistory,
          {
            id: `turn-${Date.now()}-a`,
            role: 'assistant' as const,
            text: result.spokenReply,
            timestamp: Date.now(),
          },
        ].slice(-16);
      }
      const totalLatencyMs = Date.now() - started;
      if (result.transcript) {
        appendBrowserLog({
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
        ttsAudioBase64: result.ttsAudioBase64,
        ttsMimeType: result.ttsMimeType,
        windows: [...windows],
        affectedWindowIds,
        providerUsed: result.providerUsed,
        latencyMs: totalLatencyMs,
        error: result.error,
        groundingSources: result.groundingSources,
        historyCount: conversationHistory.length,
      };
    },

    confirmPendingActions: async (proposalId?: string): Promise<AskAssistantResponse> => {
      const started = Date.now();
      const prop = pendingProposal;
      if (!prop || (proposalId && prop.id !== proposalId)) {
        return {
          transcript: '',
          spokenReply: 'No pending actions to confirm, Stevie.',
          windows: [...windows],
          affectedWindowIds: [],
          providerUsed: config.provider,
          latencyMs: Date.now() - started,
          historyCount: conversationHistory.length,
        };
      }
      pendingProposal = null;
      const affectedWindowIds = applyActions(prop.actions);
      return {
        transcript: prop.transcript,
        spokenReply: `Done, Stevie. ${prop.descriptions[0]}.`,
        windows: [...windows],
        affectedWindowIds,
        providerUsed: config.provider,
        latencyMs: Date.now() - started,
        historyCount: conversationHistory.length,
      };
    },

    cancelPendingActions: async () => {
      pendingProposal = null;
    },

    getHistory: async () => [...transcriptLog],

    getHistoryPath: async () => null,

    clearHistory: async () => {
      conversationHistory = [];
      pendingProposal = null;
      transcriptLog = [];
      try {
        localStorage.removeItem(STORAGE_HISTORY_KEY);
      } catch {
        // Ignore
      }
    },

    getTelemetry: async (): Promise<SystemTelemetrySnapshot> => ({
      timestamp: Date.now(),
      hostname: 'BRAGA-BROWSER',
      platform: navigator.platform || 'Browser Preview',
      cpuModel: 'Browser Runtime',
      cpuCores: navigator.hardwareConcurrency || 8,
      cpuUsagePercent: 18,
      memUsedGb: 6.4,
      memTotalGb: 16,
      memUsagePercent: 40,
      uptimeSec: Math.floor(performance.now() / 1000),
      drives: [{ name: 'Local', usedGb: 120, totalGb: 512, usagePercent: 23 }],
      networkInterfaces: ['browser: online'],
    }),

    openExternal: async (url: string) => {
      window.open(url, '_blank', 'noopener,noreferrer');
      return true;
    },

    listLmStudioModels: async (baseUrl?: string) =>
      fetchLmStudioModels(baseUrl || config.lmStudioBaseUrl),

    getWindows: async () => [...windows],

    getWindowById: async (id: string) => windows.find((w) => w.id === id) ?? null,

    updateWindowPayload: async (id: string, payload: InsightPayload, title?: string) => {
      let updatedRecord: InsightWindowRecord | null = null;
      windows = windows.map((w) => {
        if (w.id !== id) return w;
        updatedRecord = {
          ...w,
          title: title || w.title,
          payload,
          updatedAt: Date.now(),
        };
        return updatedRecord;
      });
      if (updatedRecord) {
        singleListeners.forEach((cb) => cb(updatedRecord!));
        emitList();
      }
      return updatedRecord;
    },

    windowAction: async (action: SingleWindowAction, id: string) => {
      if (action === 'close') {
        windows = windows.filter((w) => w.id !== id);
      } else if (action === 'minimize') {
        windows = windows.map((w) =>
          w.id === id ? { ...w, minimized: !w.minimized } : w
        );
      } else if (action === 'focus') {
        // Move focused window to end of z-order stack and restore if minimized
        const target = windows.find((w) => w.id === id);
        if (target) {
          windows = [
            ...windows.filter((w) => w.id !== id),
            { ...target, minimized: false },
          ];
        }
      } else if (action === 'toggleMaximize') {
        const stage = getStageSize();
        windows = windows.map((w) => {
          if (w.id !== id) return w;
          const cur = w.bounds ?? { x: 24, y: 18, ...defaultDims(w.type) };
          const isMax = cur.width >= stage.width - 40;
          const dims = defaultDims(w.type);
          const bounds = isMax
            ? { x: 24, y: 18, width: dims.width, height: dims.height }
            : { x: 12, y: 10, width: stage.width - 24, height: stage.height - 20 };
          return { ...w, minimized: false, bounds, updatedAt: Date.now() };
        });
      } else if (action === 'togglePin') {
        windows = windows.map((w) => {
          if (w.id !== id) return w;
          const next = { ...w, pinned: !w.pinned, updatedAt: Date.now() };
          singleListeners.forEach((cb) => cb(next));
          return next;
        });
      }
      emitList();
      return [...windows];
    },

    arrangeWindows: async (mode: ArrangeMode) => arrange(mode),

    getConfig: async () => ({ ...config }),

    saveConfig: async (partial: Partial<AssistantConfig>) => {
      config = { ...config, ...partial };
      try {
        localStorage.setItem(STORAGE_CONFIG_KEY, JSON.stringify(config));
      } catch {
        // Ignore storage quota errors
      }
      return { ...config };
    },

    onWindowsChanged: (cb) => {
      listListeners.add(cb);
      return () => {
        listListeners.delete(cb);
      };
    },

    onWindowDataUpdated: (cb) => {
      singleListeners.add(cb);
      return () => {
        singleListeners.delete(cb);
      };
    },

    onHotkeyTriggered: (cb) => {
      hotkeyListeners.add(cb);
      return () => {
        hotkeyListeners.delete(cb);
      };
    },
  };
}

let singletonBridge: VoxDeskAPI | null = null;

export function getVoxDesk(): VoxDeskAPI {
  if (typeof window !== 'undefined' && window.voxdesk) {
    return window.voxdesk;
  }
  if (!singletonBridge) {
    singletonBridge = createBrowserPreviewBridge();
  }
  return singletonBridge;
}
