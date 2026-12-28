import { BrowserWindow, screen } from 'electron';
import crypto from 'node:crypto';
import path from 'node:path';
import { normalizePayload } from '../src/services/aiOrchestrator';
import type {
  ArrangeMode,
  InsightPayload,
  InsightWindowRecord,
  InsightWindowType,
  SingleWindowAction,
  ToolActionInstruction,
  WindowBounds,
} from '../src/types/assistant';

interface ManagedInsightWindow {
  browserWindow: BrowserWindow;
  record: InsightWindowRecord;
}

export class WindowManager {
  private hubWindow: BrowserWindow | null = null;
  private windows = new Map<string, ManagedInsightWindow>();
  private preloadPath: string;
  private distIndexHtml: string;
  private isQuitting = false;

  constructor(baseDir: string) {
    this.preloadPath = path.join(baseDir, 'preload.cjs');
    this.distIndexHtml = path.join(baseDir, '../dist/index.html');
  }

  setQuitting(val: boolean): void {
    this.isQuitting = val;
  }

  private loadRoute(win: BrowserWindow, hashRoute: string): void {
    const devUrl = process.env.VITE_DEV_SERVER_URL;
    if (devUrl) {
      void win.loadURL(`${devUrl}#${hashRoute}`);
    } else {
      void win.loadFile(this.distIndexHtml, { hash: hashRoute });
    }
  }

  createOrFocusHub(alwaysOnTop: boolean): BrowserWindow {
    if (this.hubWindow && !this.hubWindow.isDestroyed()) {
      if (this.hubWindow.isMinimized()) this.hubWindow.restore();
      this.hubWindow.show();
      this.hubWindow.focus();
      return this.hubWindow;
    }

    const workArea = screen.getPrimaryDisplay().workArea;

    // Braga Desktop HUD spans the full desktop workArea as the interactive background layer
    const hub = new BrowserWindow({
      x: workArea.x,
      y: workArea.y,
      width: workArea.width,
      height: workArea.height,
      minWidth: 900,
      minHeight: 600,
      frame: false,
      show: false,
      backgroundColor: '#050507',
      alwaysOnTop,
      title: 'BRAGA // Desktop Tactical AI',
      webPreferences: {
        preload: this.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    hub.once('ready-to-show', () => {
      hub.show();
      hub.focus();
    });

    // Hide hub to Windows tray instead of killing app unless quitting
    hub.on('close', (e) => {
      if (!this.isQuitting) {
        e.preventDefault();
        hub.hide();
      }
    });

    this.loadRoute(hub, '/');
    this.hubWindow = hub;
    return hub;
  }

  getHubWindow(): BrowserWindow | null {
    return this.hubWindow && !this.hubWindow.isDestroyed() ? this.hubWindow : null;
  }

  setHubAlwaysOnTop(alwaysOnTop: boolean): void {
    const hub = this.getHubWindow();
    if (hub) {
      hub.setAlwaysOnTop(alwaysOnTop, 'floating');
    }
  }

  listRecords(): InsightWindowRecord[] {
    return Array.from(this.windows.values())
      .map((entry) => entry.record)
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  getRecord(id: string): InsightWindowRecord | null {
    return this.windows.get(id)?.record ?? null;
  }

  private broadcastRegistry(): void {
    const snapshot = this.listRecords();
    const hub = this.getHubWindow();
    if (hub) {
      hub.webContents.send('windows:changed', snapshot);
    }
    for (const { browserWindow } of this.windows.values()) {
      if (!browserWindow.isDestroyed()) {
        browserWindow.webContents.send('windows:changed', snapshot);
      }
    }
  }

  private notifySingleWindow(id: string): void {
    const entry = this.windows.get(id);
    if (entry && !entry.browserWindow.isDestroyed()) {
      entry.browserWindow.webContents.send('window:data-updated', entry.record);
    }
  }

  private defaultSizeForType(type: InsightWindowType): { width: number; height: number } {
    switch (type) {
      case 'chart':
        return { width: 580, height: 470 };
      case 'research':
        return { width: 560, height: 520 };
      case 'code':
        return { width: 600, height: 490 };
      case 'notes':
        return { width: 480, height: 470 };
    }
  }

  spawnWindow(
    type: InsightWindowType,
    title: string,
    rawPayload?: InsightPayload
  ): InsightWindowRecord {
    const id = `win-${crypto.randomUUID().slice(0, 8)}`;
    const now = Date.now();
    const payload = normalizePayload(type, rawPayload);
    const { width, height } = this.defaultSizeForType(type);
    const workArea = screen.getPrimaryDisplay().workArea;

    // Cascade offset before batch tiling runs
    const offset = (this.windows.size % 6) * 32;
    const x = Math.min(
      workArea.x + workArea.width - width - 24,
      workArea.x + 48 + offset
    );
    const y = Math.min(
      workArea.y + workArea.height - height - 24,
      workArea.y + 36 + offset
    );

    const record: InsightWindowRecord = {
      id,
      type,
      title: title || `BRAGA // ${type.toUpperCase()}`,
      createdAt: now,
      updatedAt: now,
      pinned: true,
      minimized: false,
      bounds: { x, y, width, height },
      payload,
    };

    const win = new BrowserWindow({
      x,
      y,
      width,
      height,
      minWidth: 380,
      minHeight: 320,
      frame: false,
      show: false,
      alwaysOnTop: record.pinned,
      backgroundColor: '#070709',
      title: record.title,
      webPreferences: {
        preload: this.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    win.setAlwaysOnTop(record.pinned, 'floating');

    win.once('ready-to-show', () => {
      win.show();
    });

    win.on('minimize', () => {
      const item = this.windows.get(id);
      if (item) {
        item.record = { ...item.record, minimized: true };
        this.broadcastRegistry();
      }
    });

    win.on('restore', () => {
      const item = this.windows.get(id);
      if (item) {
        item.record = { ...item.record, minimized: false };
        this.broadcastRegistry();
      }
    });

    win.on('moved', () => {
      const item = this.windows.get(id);
      if (item && !win.isDestroyed()) {
        item.record = { ...item.record, bounds: win.getBounds() };
      }
    });

    win.on('resized', () => {
      const item = this.windows.get(id);
      if (item && !win.isDestroyed()) {
        item.record = { ...item.record, bounds: win.getBounds() };
      }
    });

    win.on('closed', () => {
      this.windows.delete(id);
      this.broadcastRegistry();
    });

    this.windows.set(id, { browserWindow: win, record });
    this.loadRoute(win, `/window/${id}`);
    this.broadcastRegistry();
    return record;
  }

  updateWindow(
    id: string,
    payload: InsightPayload,
    newTitle?: string
  ): InsightWindowRecord | null {
    const entry = this.windows.get(id);
    if (!entry) return null;

    entry.record = {
      ...entry.record,
      title: newTitle || entry.record.title,
      payload,
      updatedAt: Date.now(),
    };

    if (!entry.browserWindow.isDestroyed()) {
      entry.browserWindow.setTitle(entry.record.title);
      if (entry.browserWindow.isMinimized()) {
        entry.browserWindow.restore();
      }
      entry.browserWindow.show();
    }

    this.notifySingleWindow(id);
    this.broadcastRegistry();
    return entry.record;
  }

  performWindowAction(
    action: SingleWindowAction,
    id: string
  ): InsightWindowRecord[] {
    const entry = this.windows.get(id);
    if (!entry || entry.browserWindow.isDestroyed()) {
      return this.listRecords();
    }

    const { browserWindow } = entry;
    switch (action) {
      case 'focus':
        if (browserWindow.isMinimized()) browserWindow.restore();
        browserWindow.show();
        browserWindow.focus();
        entry.record = { ...entry.record, minimized: false };
        break;
      case 'minimize':
        if (browserWindow.isMinimized()) {
          browserWindow.restore();
          browserWindow.focus();
          entry.record = { ...entry.record, minimized: false };
        } else {
          browserWindow.minimize();
          entry.record = { ...entry.record, minimized: true };
        }
        break;
      case 'togglePin': {
        const nextPin = !entry.record.pinned;
        browserWindow.setAlwaysOnTop(nextPin, 'floating');
        entry.record = { ...entry.record, pinned: nextPin, updatedAt: Date.now() };
        this.notifySingleWindow(id);
        break;
      }
      case 'close':
        browserWindow.close();
        this.windows.delete(id);
        break;
    }

    this.broadcastRegistry();
    return this.listRecords();
  }

  arrangeWindows(mode: ArrangeMode): InsightWindowRecord[] {
    const entries = Array.from(this.windows.values()).filter(
      (e) => !e.browserWindow.isDestroyed()
    );

    if (mode === 'closeAll') {
      for (const { browserWindow } of entries) {
        browserWindow.close();
      }
      this.windows.clear();
      this.broadcastRegistry();
      return [];
    }

    if (mode === 'minimizeAll') {
      for (const entry of entries) {
        entry.browserWindow.minimize();
        entry.record = { ...entry.record, minimized: true };
      }
      this.broadcastRegistry();
      return this.listRecords();
    }

    const workArea = screen.getPrimaryDisplay().workArea;
    const gap = 16;
    const usableHeight = Math.max(420, Math.round(workArea.height * 0.78));

    if (mode === 'cascade') {
      entries.forEach((entry, idx) => {
        if (entry.browserWindow.isMinimized()) entry.browserWindow.restore();
        const size = this.defaultSizeForType(entry.record.type);
        const bounds: WindowBounds = {
          x: workArea.x + 36 + idx * 38,
          y: workArea.y + 28 + idx * 34,
          width: Math.min(size.width, workArea.width - 100),
          height: Math.min(size.height, usableHeight),
        };
        entry.browserWindow.setBounds(bounds, true);
        entry.browserWindow.show();
        entry.record = { ...entry.record, minimized: false, bounds };
      });
      this.broadcastRegistry();
      return this.listRecords();
    }

    // Smart Tiling Grid ('tile')
    const count = entries.length;
    if (count === 0) return [];

    const cols = count === 1 ? 1 : count <= 4 ? 2 : 3;
    const rows = Math.ceil(count / cols);
    const cellW = Math.floor((workArea.width - gap * (cols + 1)) / cols);
    const cellH = Math.floor((usableHeight - gap * (rows + 1)) / rows);

    entries.forEach((entry, idx) => {
      if (entry.browserWindow.isMinimized()) entry.browserWindow.restore();
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const bounds: WindowBounds = {
        x: workArea.x + gap + col * (cellW + gap),
        y: workArea.y + gap + row * (cellH + gap),
        width: Math.max(380, cellW),
        height: Math.max(320, cellH),
      };
      entry.browserWindow.setBounds(bounds, true);
      entry.browserWindow.show();
      entry.record = { ...entry.record, minimized: false, bounds };
    });

    this.broadcastRegistry();
    return this.listRecords();
  }

  applyToolActions(actions: ToolActionInstruction[]): string[] {
    const affectedIds: string[] = [];
    let spawnedCount = 0;

    for (const act of actions) {
      if (act.action === 'spawn_window' && act.windowType) {
        const created = this.spawnWindow(
          act.windowType,
          act.title || `VoxDesk ${act.windowType}`,
          act.payload
        );
        affectedIds.push(created.id);
        spawnedCount += 1;
      } else if (act.action === 'update_window' && act.windowId && act.payload) {
        const updated = this.updateWindow(act.windowId, act.payload, act.title);
        if (updated) affectedIds.push(updated.id);
      } else if (act.action === 'close_window' && act.windowId) {
        this.performWindowAction('close', act.windowId);
        affectedIds.push(act.windowId);
      } else if (act.action === 'arrange_windows' && act.arrangeMode) {
        this.arrangeWindows(act.arrangeMode);
      }
    }

    // Automatically tile when spawning multiple windows at once or filling clean layout
    if (spawnedCount >= 2 || (spawnedCount === 1 && this.windows.size === 2)) {
      this.arrangeWindows('tile');
    }

    return affectedIds;
  }
}
