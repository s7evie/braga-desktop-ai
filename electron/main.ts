import {
  app,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  session,
  Tray,
} from 'electron';
import { processAssistantQuery } from '../src/services/aiOrchestrator';
import type {
  ArrangeMode,
  AskAssistantRequest,
  AskAssistantResponse,
  AssistantConfig,
  InsightPayload,
  SingleWindowAction,
} from '../src/types/assistant';
import { loadConfig, saveConfig } from './configStore';
import { WindowManager } from './windowManager';

let windowManager: WindowManager | null = null;
let tray: Tray | null = null;
let registeredShortcut: string | null = null;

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

function registerIpcHandlers(): void {
  ipcMain.handle(
    'assistant:ask',
    async (_event, req: AskAssistantRequest): Promise<AskAssistantResponse> => {
      if (!windowManager) {
        throw new Error('Window manager not initialized');
      }
      const started = Date.now();
      const config = loadConfig();
      const currentWindows = windowManager.listRecords();

      const result = await processAssistantQuery(req, currentWindows, config);
      const affectedWindowIds = windowManager.applyToolActions(result.actions);

      return {
        transcript: result.transcript,
        spokenReply: result.spokenReply,
        ttsAudioBase64: result.ttsAudioBase64,
        ttsMimeType: result.ttsMimeType,
        windows: windowManager.listRecords(),
        affectedWindowIds,
        providerUsed: result.providerUsed,
        latencyMs: Date.now() - started,
        error: result.error,
      };
    }
  );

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

const gotSingleLock = app.requestSingleInstanceLock();
if (!gotSingleLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const cfg = loadConfig();
    windowManager?.createOrFocusHub(cfg.alwaysOnTopHub);
  });

  app.whenReady().then(() => {
    // Allow microphone access automatically for VoxDesk voice capture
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

    app.on('activate', () => {
      windowManager?.createOrFocusHub(loadConfig().alwaysOnTopHub);
    });
  });

  app.on('before-quit', () => {
    windowManager?.setQuitting(true);
    globalShortcut.unregisterAll();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
