import type {
  ArrangeMode,
  AskAssistantRequest,
  AskAssistantResponse,
  AssistantConfig,
  InsightPayload,
  InsightWindowRecord,
  InsightWindowType,
  SingleWindowAction,
  ToolActionInstruction,
  VoxDeskAPI,
  WindowBounds,
} from '../types/assistant';
import { normalizePayload, processAssistantQuery } from './aiOrchestrator';

const STORAGE_CONFIG_KEY = 'voxdesk.browser.config.v1';

const DEFAULT_BROWSER_CONFIG: AssistantConfig = {
  provider: 'gemini',
  geminiApiKey: '',
  geminiModel: 'gemini-2.5-flash',
  openaiApiKey: '',
  openaiModel: 'gpt-4o-mini',
  voiceOutputEnabled: true,
  handsFreeVad: false,
  speechRate: 1.0,
  globalShortcut: 'Alt+Space',
  alwaysOnTopHub: true,
};

function createBrowserPreviewBridge(): VoxDeskAPI {
  let windows: InsightWindowRecord[] = [];
  const listListeners = new Set<(list: InsightWindowRecord[]) => void>();
  const singleListeners = new Set<(win: InsightWindowRecord) => void>();
  const hotkeyListeners = new Set<() => void>();

  const loadBrowserConfig = (): AssistantConfig => {
    try {
      const raw = localStorage.getItem(STORAGE_CONFIG_KEY);
      if (!raw) return { ...DEFAULT_BROWSER_CONFIG };
      return { ...DEFAULT_BROWSER_CONFIG, ...(JSON.parse(raw) as Partial<AssistantConfig>) };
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
      const result = await processAssistantQuery(req, windows, config);
      const affectedWindowIds = applyActions(result.actions);
      return {
        transcript: result.transcript,
        spokenReply: result.spokenReply,
        ttsAudioBase64: result.ttsAudioBase64,
        ttsMimeType: result.ttsMimeType,
        windows: [...windows],
        affectedWindowIds,
        providerUsed: result.providerUsed,
        latencyMs: Date.now() - started,
        error: result.error,
      };
    },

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
