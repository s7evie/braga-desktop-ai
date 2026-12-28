import { contextBridge, ipcRenderer } from 'electron';
import type {
  ArrangeMode,
  AskAssistantRequest,
  AssistantConfig,
  InsightPayload,
  InsightWindowRecord,
  SingleWindowAction,
  VoxDeskAPI,
} from '../src/types/assistant';

const api: VoxDeskAPI = {
  isElectron: true,
  platform: process.platform,

  ask: (req: AskAssistantRequest) => ipcRenderer.invoke('assistant:ask', req),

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
