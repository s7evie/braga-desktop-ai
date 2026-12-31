import { contextBridge, ipcRenderer } from 'electron';
import type {
  ArrangeMode,
  AskAssistantRequest,
  AssistantConfig,
  InsightPayload,
  InsightWindowRecord,
  MemoryCategory,
  SingleWindowAction,
  VoiceProfile,
  VoxDeskAPI,
} from '../src/types/assistant';

const api: VoxDeskAPI = {
  isElectron: true,
  platform: process.platform,

  ask: (req: AskAssistantRequest) => ipcRenderer.invoke('assistant:ask', req),

  confirmPendingActions: (proposalId?: string) =>
    ipcRenderer.invoke('assistant:confirm-actions', proposalId),

  cancelPendingActions: () => ipcRenderer.invoke('assistant:cancel-actions'),

  getHistory: () => ipcRenderer.invoke('assistant:get-history'),

  getHistoryPath: () => ipcRenderer.invoke('assistant:get-history-path'),

  revealHistoryFile: () => ipcRenderer.invoke('assistant:reveal-history-file'),

  logUatEvent: (
    category: 'window' | 'webview' | 'system' | 'error',
    event: string,
    details?: Record<string, unknown>
  ) => ipcRenderer.invoke('uat:log-event', { category, event, details }),

  clearHistory: () => ipcRenderer.invoke('assistant:clear-history'),

  getMemories: () => ipcRenderer.invoke('memory:list'),

  addMemory: (text: string, category?: MemoryCategory) =>
    ipcRenderer.invoke('memory:add', { text, category }),

  deleteMemory: (id: string) => ipcRenderer.invoke('memory:delete', id),

  clearMemories: () => ipcRenderer.invoke('memory:clear'),

  captureScreen: () => ipcRenderer.invoke('screen:capture'),

  getTelemetry: () => ipcRenderer.invoke('telemetry:get'),

  openExternal: (url: string) => ipcRenderer.invoke('shell:open-external', url),

  resolveWebFallback: (req: {
    failedUrl: string;
    title?: string;
    description?: string;
    errorReason?: string;
    attemptedUrls?: string[];
  }) => ipcRenderer.invoke('web:resolve-fallback', req),

  listLmStudioModels: (baseUrl?: string) =>
    ipcRenderer.invoke('lmstudio:list-models', baseUrl),

  getWindows: () => ipcRenderer.invoke('windows:list'),

  getWindowById: (id: string) => ipcRenderer.invoke('windows:get', id),

  updateWindowPayload: (id: string, payload: InsightPayload, title?: string) =>
    ipcRenderer.invoke('windows:update-payload', { id, payload, title }),

  windowAction: (action: SingleWindowAction, id: string) =>
    ipcRenderer.invoke('windows:action', { action, id }),

  arrangeWindows: (mode: ArrangeMode) =>
    ipcRenderer.invoke('windows:arrange', mode),

  getConfig: () => ipcRenderer.invoke('config:get'),

  saveConfig: (partial: Partial<AssistantConfig>) =>
    ipcRenderer.invoke('config:save', partial),

  previewVoice: (opts: {
    text: string;
    voiceProfile?: VoiceProfile;
    speechRate?: number;
  }) => ipcRenderer.invoke('voice:preview', opts),

  hubControl: (action: 'minimize' | 'toggleMaximize' | 'close') =>
    ipcRenderer.invoke('hub:control', action),

  onWindowsChanged: (cb: (windows: InsightWindowRecord[]) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, list: InsightWindowRecord[]) => {
      cb(list);
    };
    ipcRenderer.on('windows:changed', handler);
    return () => {
      ipcRenderer.removeListener('windows:changed', handler);
    };
  },

  onWindowDataUpdated: (cb: (win: InsightWindowRecord) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, record: InsightWindowRecord) => {
      cb(record);
    };
    ipcRenderer.on('window:data-updated', handler);
    return () => {
      ipcRenderer.removeListener('window:data-updated', handler);
    };
  },

  onHotkeyTriggered: (cb: () => void) => {
    const handler = () => cb();
    ipcRenderer.on('hub:hotkey-triggered', handler);
    return () => {
      ipcRenderer.removeListener('hub:hotkey-triggered', handler);
    };
  },
};

contextBridge.exposeInMainWorld('voxdesk', api);
