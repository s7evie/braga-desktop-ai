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
  WindowPositionSpec,
  WindowResizeSpec,
  WindowSnapZone,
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
        sandbox: true,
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

  unpinAllInsightWindows(): void {
    let changed = false;
    for (const [id, entry] of this.windows.entries()) {
      if (entry.record.pinned && !entry.browserWindow.isDestroyed()) {
        entry.browserWindow.setAlwaysOnTop(false);
        entry.record = { ...entry.record, pinned: false, updatedAt: Date.now() };
        this.notifySingleWindow(id);
        changed = true;
      }
    }
    if (changed) {
      this.broadcastRegistry();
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
      case 'webcam':
        return { width: 600, height: 480 };
      case 'web':
        return { width: 760, height: 560 };
      case 'telemetry':
        return { width: 560, height: 500 };
      case 'timer':
        return { width: 460, height: 420 };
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
        sandbox: true,
        webviewTag: type === 'web',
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

    const prevPayload = entry.record.payload;
    let nextPayload = payload;
    if (prevPayload.kind === 'web' && payload.kind === 'web') {
      if (payload.url && payload.url !== prevPayload.url && !payload.previousUrl) {
        nextPayload = {
          ...payload,
          previousUrl: prevPayload.url,
        };
      } else if (payload.url === prevPayload.url) {
        // Preserve indexed pageLinks, pageTitle, pageTextExcerpt, and back-navigation history on same-URL updates
        nextPayload = {
          ...payload,
          pageTitle: payload.pageTitle ?? prevPayload.pageTitle,
          pageLinks:
            payload.pageLinks !== undefined
              ? payload.pageLinks
              : prevPayload.pageLinks,
          navLinks:
            payload.navLinks !== undefined
              ? payload.navLinks
              : prevPayload.navLinks,
          pageTextExcerpt:
            payload.pageTextExcerpt !== undefined
              ? payload.pageTextExcerpt
              : prevPayload.pageTextExcerpt,
          previousUrl: payload.previousUrl ?? prevPayload.previousUrl,
          zoomFactor: payload.zoomFactor ?? prevPayload.zoomFactor,
        };
      }
    }

    entry.record = {
      ...entry.record,
      title: newTitle || entry.record.title,
      payload: nextPayload,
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
      case 'toggleMaximize': {
        const workArea = screen.getPrimaryDisplay().workArea;
        const usableH = Math.max(460, workArea.height - 230);
        const cur = browserWindow.getBounds();
        const isAlreadyLarge = cur.width >= workArea.width - 60 && cur.height >= usableH - 40;
        if (isAlreadyLarge) {
          this.resizeWindow(id, { preset: 'medium' });
        } else {
          this.resizeWindow(id, { preset: 'maximize' });
        }
        return this.listRecords();
      }
      case 'close':
        browserWindow.close();
        this.windows.delete(id);
        break;
    }

    this.broadcastRegistry();
    return this.listRecords();
  }

  resizeWindow(id: string, spec: WindowResizeSpec): InsightWindowRecord | null {
    const entry = this.windows.get(id);
    if (!entry || entry.browserWindow.isDestroyed()) return null;

    const workArea = screen.getPrimaryDisplay().workArea;
    const maxW = Math.max(480, workArea.width - 24);
    // Keep the bottom Braga command console accessible
    const maxH = Math.max(400, workArea.height - 210);
    const cur = entry.browserWindow.getBounds();
    const defaults = this.defaultSizeForType(entry.record.type);

    let nextW = cur.width;
    let nextH = cur.height;

    if (spec.preset === 'maximize') {
      nextW = maxW;
      nextH = maxH;
    } else if (spec.preset === 'large') {
      nextW = Math.round(maxW * 0.78);
      nextH = Math.round(maxH * 0.86);
    } else if (spec.preset === 'medium') {
      nextW = defaults.width;
      nextH = defaults.height;
    } else if (spec.preset === 'small') {
      nextW = 440;
      nextH = 340;
    } else {
      if (typeof spec.scale === 'number' && spec.scale > 0) {
        const clampedScale = Math.max(0.35, Math.min(3.0, spec.scale));
        nextW = Math.round(cur.width * clampedScale);
        nextH = Math.round(cur.height * clampedScale);
      }
      if (typeof spec.width === 'number' && spec.width > 0) {
        nextW = Math.round(spec.width);
      }
      if (typeof spec.height === 'number' && spec.height > 0) {
        nextH = Math.round(spec.height);
      }
    }

    nextW = Math.max(380, Math.min(maxW, nextW));
    nextH = Math.max(320, Math.min(maxH, nextH));

    const nextX = Math.max(
      workArea.x + 12,
      Math.min(cur.x, workArea.x + workArea.width - nextW - 12)
    );
    const nextY = Math.max(
      workArea.y + 56,
      Math.min(cur.y, workArea.y + workArea.height - nextH - 12)
    );

    const bounds: WindowBounds = { x: nextX, y: nextY, width: nextW, height: nextH };
    if (entry.browserWindow.isMinimized()) entry.browserWindow.restore();
    entry.browserWindow.setBounds(bounds, true);
    entry.browserWindow.show();
    entry.browserWindow.focus();

    entry.record = {
      ...entry.record,
      minimized: false,
      bounds,
      updatedAt: Date.now(),
    };
    this.notifySingleWindow(id);
    this.broadcastRegistry();
    return entry.record;
  }

  private resolveTargetWorkArea(
    currentBounds: WindowBounds,
    displayTarget?: WindowPositionSpec['display']
  ): { workArea: Electron.Rectangle; isPrimary: boolean } {
    const primary = screen.getPrimaryDisplay();
    const allDisplays =
      typeof screen.getAllDisplays === 'function'
        ? screen.getAllDisplays()
        : [primary];

    if (allDisplays.length <= 1 || !displayTarget) {
      // Keep the window on its current display if no target display was requested
      if (!displayTarget && allDisplays.length > 1) {
        const cx = currentBounds.x + currentBounds.width / 2;
        const cy = currentBounds.y + currentBounds.height / 2;
        const hosting = allDisplays.find(
          (d) =>
            cx >= d.workArea.x &&
            cx <= d.workArea.x + d.workArea.width &&
            cy >= d.workArea.y &&
            cy <= d.workArea.y + d.workArea.height
        );
        if (hosting) {
          return {
            workArea: hosting.workArea,
            isPrimary: hosting.id === primary.id,
          };
        }
      }
      return { workArea: primary.workArea, isPrimary: true };
    }

    if (displayTarget === 'primary') {
      return { workArea: primary.workArea, isPrimary: true };
    }

    if (typeof displayTarget === 'number') {
      const idx = Math.max(0, Math.min(allDisplays.length - 1, displayTarget - 1));
      const chosen = allDisplays[idx];
      return { workArea: chosen.workArea, isPrimary: chosen.id === primary.id };
    }

    // 'next' or 'previous' display
    const cx = currentBounds.x + currentBounds.width / 2;
    const cy = currentBounds.y + currentBounds.height / 2;
    const curIdx = Math.max(
      0,
      allDisplays.findIndex(
        (d) =>
          cx >= d.workArea.x &&
          cx <= d.workArea.x + d.workArea.width &&
          cy >= d.workArea.y &&
          cy <= d.workArea.y + d.workArea.height
      )
    );
    const delta = displayTarget === 'previous' ? -1 : 1;
    const nextIdx = (curIdx + delta + allDisplays.length) % allDisplays.length;
    const nextDisp = allDisplays[nextIdx];
    return { workArea: nextDisp.workArea, isPrimary: nextDisp.id === primary.id };
  }

  private computeSnapBounds(
    zone: WindowSnapZone,
    workArea: Electron.Rectangle,
    isPrimary: boolean,
    currentBounds: WindowBounds
  ): WindowBounds {
    const gap = 12;
    const topMargin = isPrimary ? 56 : gap;
    const bottomReserve = isPrimary ? 198 : gap;
    const left = workArea.x + gap;
    const top = workArea.y + topMargin;
    const usableW = Math.max(480, workArea.width - gap * 2);
    const usableH = Math.max(360, workArea.height - topMargin - bottomReserve);
    const halfW = Math.floor((usableW - gap) / 2);
    const halfH = Math.floor((usableH - gap) / 2);
    const thirdW = Math.floor((usableW - gap * 2) / 3);
    const twoThirdW = usableW - thirdW - gap;
    const pipW = Math.min(440, Math.round(usableW * 0.28));
    const pipH = Math.min(290, Math.round(usableH * 0.36));

    switch (zone) {
      case 'left-half':
        return { x: left, y: top, width: halfW, height: usableH };
      case 'right-half':
        return { x: left + halfW + gap, y: top, width: halfW, height: usableH };
      case 'top-half':
        return { x: left, y: top, width: usableW, height: halfH };
      case 'bottom-half':
        return { x: left, y: top + halfH + gap, width: usableW, height: halfH };
      case 'top-left':
        return { x: left, y: top, width: halfW, height: halfH };
      case 'top-right':
        return { x: left + halfW + gap, y: top, width: halfW, height: halfH };
      case 'bottom-left':
        return { x: left, y: top + halfH + gap, width: halfW, height: halfH };
      case 'bottom-right':
        return { x: left + halfW + gap, y: top + halfH + gap, width: halfW, height: halfH };
      case 'left-third':
        return { x: left, y: top, width: thirdW, height: usableH };
      case 'centre-third':
        return { x: left + thirdW + gap, y: top, width: thirdW, height: usableH };
      case 'right-third':
        return { x: left + (thirdW + gap) * 2, y: top, width: thirdW, height: usableH };
      case 'left-two-thirds':
        return { x: left, y: top, width: twoThirdW, height: usableH };
      case 'right-two-thirds':
        return { x: left + thirdW + gap, y: top, width: twoThirdW, height: usableH };
      case 'maximize':
        return { x: left, y: top, width: usableW, height: usableH };
      case 'pip-top-right':
        return { x: left + usableW - pipW, y: top, width: pipW, height: pipH };
      case 'pip-bottom-right':
        return {
          x: left + usableW - pipW,
          y: top + usableH - pipH,
          width: pipW,
          height: pipH,
        };
      case 'pip-top-left':
        return { x: left, y: top, width: pipW, height: pipH };
      case 'pip-bottom-left':
        return { x: left, y: top + usableH - pipH, width: pipW, height: pipH };
      case 'centre': {
        const w = Math.min(usableW, Math.max(420, currentBounds.width));
        const h = Math.min(usableH, Math.max(340, currentBounds.height));
        return {
          x: left + Math.floor((usableW - w) / 2),
          y: top + Math.floor((usableH - h) / 2),
          width: w,
          height: h,
        };
      }
    }
  }

  positionWindow(id: string, spec: WindowPositionSpec): InsightWindowRecord | null {
    const entry = this.windows.get(id);
    if (!entry || entry.browserWindow.isDestroyed()) return null;

    const cur = entry.browserWindow.getBounds();
    const { workArea, isPrimary } = this.resolveTargetWorkArea(cur, spec.display);

    let bounds: WindowBounds;
    if (spec.zone) {
      bounds = this.computeSnapBounds(spec.zone, workArea, isPrimary, cur);
    } else if (spec.display) {
      // Moving to another monitor without explicit zone: centre cleanly on target display
      bounds = this.computeSnapBounds('centre', workArea, isPrimary, cur);
    } else {
      const dx = spec.nudgeX ?? 0;
      const dy = spec.nudgeY ?? 0;
      const minX = workArea.x + 12;
      const maxX = Math.max(minX, workArea.x + workArea.width - cur.width - 12);
      const minY = workArea.y + (isPrimary ? 56 : 12);
      const maxY = Math.max(minY, workArea.y + workArea.height - cur.height - 12);
      bounds = {
        x: Math.max(minX, Math.min(maxX, cur.x + dx)),
        y: Math.max(minY, Math.min(maxY, cur.y + dy)),
        width: cur.width,
        height: cur.height,
      };
    }

    const nextPinned =
      typeof spec.pinned === 'boolean'
        ? spec.pinned
        : spec.zone?.startsWith('pip-')
          ? true
          : entry.record.pinned;

    if (entry.browserWindow.isMinimized()) entry.browserWindow.restore();
    if (nextPinned !== entry.record.pinned) {
      entry.browserWindow.setAlwaysOnTop(nextPinned, 'floating');
    }
    entry.browserWindow.setBounds(bounds, true);
    entry.browserWindow.show();
    entry.browserWindow.focus();

    entry.record = {
      ...entry.record,
      pinned: nextPinned,
      minimized: false,
      bounds,
      updatedAt: Date.now(),
    };
    this.notifySingleWindow(id);
    this.broadcastRegistry();
    return entry.record;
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

    if (mode === 'swap') {
      const visible = entries.filter((e) => !e.record.minimized);
      if (visible.length >= 2) {
        const a = visible[visible.length - 2];
        const b = visible[visible.length - 1];
        const boundsA = a.browserWindow.getBounds();
        const boundsB = b.browserWindow.getBounds();
        a.browserWindow.setBounds(boundsB, true);
        b.browserWindow.setBounds(boundsA, true);
        a.record = { ...a.record, bounds: boundsB, updatedAt: Date.now() };
        b.record = { ...b.record, bounds: boundsA, updatedAt: Date.now() };
        this.broadcastRegistry();
      }
      return this.listRecords();
    }

    const workArea = screen.getPrimaryDisplay().workArea;
    const gap = 16;
    const topMargin = 56;
    const usableHeight = Math.max(400, workArea.height - topMargin - 198);

    if (mode === 'sideBySide' && entries.length > 0) {
      const count = entries.length;
      const cellW = Math.max(360, Math.floor((workArea.width - gap * (count + 1)) / count));
      entries.forEach((entry, idx) => {
        if (entry.browserWindow.isMinimized()) entry.browserWindow.restore();
        const bounds: WindowBounds = {
          x: workArea.x + gap + idx * (cellW + gap),
          y: workArea.y + topMargin,
          width: cellW,
          height: usableHeight,
        };
        entry.browserWindow.setBounds(bounds, true);
        entry.browserWindow.show();
        entry.record = { ...entry.record, minimized: false, bounds };
      });
      this.broadcastRegistry();
      return this.listRecords();
    }

    if (mode === 'topBottom' && entries.length > 0) {
      const count = entries.length;
      const cellH = Math.max(260, Math.floor((usableHeight - gap * (count - 1)) / count));
      entries.forEach((entry, idx) => {
        if (entry.browserWindow.isMinimized()) entry.browserWindow.restore();
        const bounds: WindowBounds = {
          x: workArea.x + gap,
          y: workArea.y + topMargin + idx * (cellH + gap),
          width: Math.max(480, workArea.width - gap * 2),
          height: cellH,
        };
        entry.browserWindow.setBounds(bounds, true);
        entry.browserWindow.show();
        entry.record = { ...entry.record, minimized: false, bounds };
      });
      this.broadcastRegistry();
      return this.listRecords();
    }

    if (mode === 'focusLeft' && entries.length > 0) {
      const totalW = workArea.width - gap * 2;
      if (entries.length === 1) {
        this.positionWindow(entries[0].record.id, { zone: 'left-two-thirds' });
        return this.listRecords();
      }
      const primaryW = Math.floor((totalW - gap) * 0.62);
      const sideW = totalW - primaryW - gap;
      const sideCount = entries.length - 1;
      const sideH = Math.max(240, Math.floor((usableHeight - gap * (sideCount - 1)) / sideCount));

      entries.forEach((entry, idx) => {
        if (entry.browserWindow.isMinimized()) entry.browserWindow.restore();
        const bounds: WindowBounds =
          idx === 0
            ? {
                x: workArea.x + gap,
                y: workArea.y + topMargin,
                width: primaryW,
                height: usableHeight,
              }
            : {
                x: workArea.x + gap + primaryW + gap,
                y: workArea.y + topMargin + (idx - 1) * (sideH + gap),
                width: sideW,
                height: sideH,
              };
        entry.browserWindow.setBounds(bounds, true);
        entry.browserWindow.show();
        entry.record = { ...entry.record, minimized: false, bounds };
      });
      this.broadcastRegistry();
      return this.listRecords();
    }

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
    let maximizedAny = false;

    for (const act of actions) {
      if (act.action === 'spawn_window' && act.windowType) {
        const created = this.spawnWindow(
          act.windowType,
          act.title || `Braga ${act.windowType}`,
          act.payload
        );
        affectedIds.push(created.id);
        spawnedCount += 1;
        if (act.resize) {
          this.resizeWindow(created.id, act.resize);
          if (act.resize.preset === 'maximize') maximizedAny = true;
        }
      } else if (act.action === 'update_window' && act.windowId && act.payload) {
        const updated = this.updateWindow(act.windowId, act.payload, act.title);
        if (updated) affectedIds.push(updated.id);
      } else if (act.action === 'close_window' && act.windowId) {
        this.performWindowAction('close', act.windowId);
        affectedIds.push(act.windowId);
      } else if (act.action === 'resize_window' && act.windowId && act.resize) {
        const resized = this.resizeWindow(act.windowId, act.resize);
        if (resized) affectedIds.push(resized.id);
        if (act.resize.preset === 'maximize') maximizedAny = true;
      } else if (act.action === 'position_window' && act.windowId && act.position) {
        const moved = this.positionWindow(act.windowId, act.position);
        if (moved) affectedIds.push(moved.id);
      } else if (act.action === 'arrange_windows' && act.arrangeMode) {
        this.arrangeWindows(act.arrangeMode);
      }
    }

    // Automatically tile when spawning multiple windows at once or filling clean layout
    if (!maximizedAny && (spawnedCount >= 2 || (spawnedCount === 1 && this.windows.size === 2))) {
      this.arrangeWindows('tile');
    }

    return affectedIds;
  }
}
