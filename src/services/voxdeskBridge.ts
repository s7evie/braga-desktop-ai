import type { VoxDeskAPI } from '../types/assistant';

let previewPromise: Promise<VoxDeskAPI> | null = null;
let loadedPreview: VoxDeskAPI | null = null;

function loadPreviewBridge(): Promise<VoxDeskAPI> {
  if (loadedPreview) return Promise.resolve(loadedPreview);
  if (!previewPromise) {
    previewPromise = import('./browserPreviewBridge').then((mod) => {
      loadedPreview = mod.createBrowserPreviewBridge();
      return loadedPreview;
    });
  }
  return previewPromise;
}

/**
 * Lightweight synchronous proxy used ONLY in non-Electron browser preview / tests.
 * Keeping `aiOrchestrator.ts` behind a dynamic `import()` prevents Electron's HUD
 * and floating insight windows from downloading or parsing ~160 KB of dead code.
 */
function createLazyPreviewProxy(): VoxDeskAPI {
  const subscribeLazy = <T extends (...args: never[]) => void>(
    register: (api: VoxDeskAPI, cb: T) => () => void,
    cb: T
  ): (() => void) => {
    let active = true;
    let realUnsub: (() => void) | null = null;
    void loadPreviewBridge().then((api) => {
      if (!active) return;
      realUnsub = register(api, cb);
    });
    return () => {
      active = false;
      realUnsub?.();
    };
  };

  return {
    isElectron: false,
    platform: 'browser-preview',
    ask: async (req) => (await loadPreviewBridge()).ask(req),
    confirmPendingActions: async (proposalId) =>
      (await loadPreviewBridge()).confirmPendingActions(proposalId),
    cancelPendingActions: async () =>
      (await loadPreviewBridge()).cancelPendingActions(),
    clearHistory: async () => (await loadPreviewBridge()).clearHistory(),
    getHistory: async () => (await loadPreviewBridge()).getHistory?.() ?? [],
    getMemories: async () => (await loadPreviewBridge()).getMemories?.() ?? [],
    addMemory: async (text, category) =>
      (await loadPreviewBridge()).addMemory?.(text, category) ?? null,
    deleteMemory: async (id) =>
      (await loadPreviewBridge()).deleteMemory?.(id) ?? [],
    clearMemories: async () => (await loadPreviewBridge()).clearMemories?.(),
    listLmStudioModels: async (baseUrl) =>
      (await loadPreviewBridge()).listLmStudioModels?.(baseUrl) ?? [],
    getTelemetry: async () => (await loadPreviewBridge()).getTelemetry(),
    openExternal: async (url) =>
      (await loadPreviewBridge()).openExternal?.(url) ?? false,
    getWindows: async () => (await loadPreviewBridge()).getWindows(),
    getWindowById: async (id) => (await loadPreviewBridge()).getWindowById(id),
    updateWindowPayload: async (id, payload, title) =>
      (await loadPreviewBridge()).updateWindowPayload(id, payload, title),
    windowAction: async (action, id) =>
      (await loadPreviewBridge()).windowAction(action, id),
    arrangeWindows: async (mode) =>
      (await loadPreviewBridge()).arrangeWindows(mode),
    getConfig: async () => (await loadPreviewBridge()).getConfig(),
    saveConfig: async (partial) =>
      (await loadPreviewBridge()).saveConfig(partial),
    onWindowsChanged: (cb) =>
      subscribeLazy((api, fn) => api.onWindowsChanged(fn), cb),
    onWindowDataUpdated: (cb) =>
      subscribeLazy((api, fn) => api.onWindowDataUpdated(fn), cb),
    onHotkeyTriggered: (cb) =>
      subscribeLazy((api, fn) => api.onHotkeyTriggered(fn), cb),
  };
}

let singletonBridge: VoxDeskAPI | null = null;

export function getVoxDesk(): VoxDeskAPI {
  if (typeof window !== 'undefined' && window.voxdesk) {
    return window.voxdesk;
  }
  if (!singletonBridge) {
    singletonBridge = createLazyPreviewProxy();
  }
  return singletonBridge;
}
