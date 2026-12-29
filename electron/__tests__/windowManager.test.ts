// @vitest-environment node
import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotesPayload, WindowBounds } from '../../src/types/assistant';

class MockBrowserWindow extends EventEmitter {
  static instances: MockBrowserWindow[] = [];

  options: Record<string, unknown>;
  bounds: WindowBounds;
  title: string;
  alwaysOnTop = false;
  visible = false;
  minimized = false;
  destroyed = false;
  loadedUrl: string | null = null;
  loadedFile: { filePath: string; hash?: string } | null = null;

  webContents = {
    send: vi.fn(),
  };

  constructor(options: Record<string, unknown>) {
    super();
    this.options = options;
    this.bounds = {
      x: Number(options.x ?? 0),
      y: Number(options.y ?? 0),
      width: Number(options.width ?? 600),
      height: Number(options.height ?? 450),
    };
    this.title = String(options.title ?? '');
    this.alwaysOnTop = Boolean(options.alwaysOnTop);
    MockBrowserWindow.instances.push(this);
  }

  loadURL(url: string): Promise<void> {
    this.loadedUrl = url;
    return Promise.resolve();
  }

  loadFile(filePath: string, opts?: { hash?: string }): Promise<void> {
    this.loadedFile = { filePath, hash: opts?.hash };
    return Promise.resolve();
  }

  show = vi.fn(() => {
    this.visible = true;
  });

  hide = vi.fn(() => {
    this.visible = false;
  });

  focus = vi.fn();

  minimize = vi.fn(() => {
    this.minimized = true;
    this.emit('minimize');
  });

  restore = vi.fn(() => {
    this.minimized = false;
    this.emit('restore');
  });

  close = vi.fn(() => {
    let prevented = false;
    this.emit('close', {
      preventDefault: () => {
        prevented = true;
      },
    });
    if (!prevented) {
      this.destroyed = true;
      this.emit('closed');
    }
  });

  isMinimized = vi.fn(() => this.minimized);
  isDestroyed = vi.fn(() => this.destroyed);

  setAlwaysOnTop = vi.fn((flag: boolean) => {
    this.alwaysOnTop = flag;
  });

  setTitle = vi.fn((title: string) => {
    this.title = title;
  });

  getBounds = vi.fn(() => ({ ...this.bounds }));

  setBounds = vi.fn((next: WindowBounds) => {
    this.bounds = { ...next };
  });
}

vi.mock('electron', () => ({
  BrowserWindow: MockBrowserWindow,
  screen: {
    getPrimaryDisplay: vi.fn(() => ({
      id: 1,
      workArea: { x: 0, y: 0, width: 1920, height: 1040 },
    })),
    getAllDisplays: vi.fn(() => [
      { id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1040 } },
      { id: 2, workArea: { x: 1920, y: 0, width: 1920, height: 1040 } },
    ]),
  },
}));

describe('electron/windowManager', () => {
  beforeEach(() => {
    MockBrowserWindow.instances = [];
    delete process.env.VITE_DEV_SERVER_URL;
  });

  it('creates the full-workArea HUD hub window, hides to tray on close, and quits when quitting flag is set', async () => {
    const { WindowManager } = await import('../windowManager');
    const wm = new WindowManager('/app/dist-electron');

    const hub = wm.createOrFocusHub(false) as unknown as MockBrowserWindow;
    expect(hub.bounds).toEqual({ x: 0, y: 0, width: 1920, height: 1040 });
    expect(hub.loadedFile?.hash).toBe('/');

    // Re-calling focuses existing hub instead of creating a duplicate
    const sameHub = wm.createOrFocusHub(false) as unknown as MockBrowserWindow;
    expect(sameHub).toBe(hub);
    expect(MockBrowserWindow.instances).toHaveLength(1);

    // Closing without quitting hides the hub instead of destroying it
    hub.close();
    expect(hub.hide).toHaveBeenCalledTimes(1);
    expect(hub.isDestroyed()).toBe(false);

    // Closing while quitting destroys the hub
    wm.setQuitting(true);
    hub.close();
    expect(hub.isDestroyed()).toBe(true);
    expect(wm.getHubWindow()).toBeNull();
  });

  it('spawns, updates, pins, minimizes, tiles, cascades, and closes insight windows via tool actions', async () => {
    const { WindowManager } = await import('../windowManager');
    const wm = new WindowManager('/app/dist-electron');
    const hub = wm.createOrFocusHub(false) as unknown as MockBrowserWindow;

    // Applying 2 spawn actions should auto-tile both windows across 2 columns
    const affected = wm.applyToolActions([
      { action: 'spawn_window', windowType: 'chart', title: 'LCOE Chart' },
      { action: 'spawn_window', windowType: 'research', title: 'Energy Brief' },
    ]);

    expect(affected).toHaveLength(2);
    expect(wm.listRecords()).toHaveLength(2);

    const chartWin = MockBrowserWindow.instances[1];
    const briefWin = MockBrowserWindow.instances[2];
    expect(chartWin.loadedFile?.hash).toBe(`/window/${affected[0]}`);
    expect(briefWin.loadedFile?.hash).toBe(`/window/${affected[1]}`);

    // Auto-tile positions window 1 in left column and window 2 in right column
    expect(chartWin.setBounds).toHaveBeenCalled();
    expect(briefWin.setBounds).toHaveBeenCalled();
    expect(briefWin.bounds.x).toBeGreaterThan(chartWin.bounds.x);

    // Update window payload notifies the window and hub
    const notesPayload: NotesPayload = {
      kind: 'notes',
      markdownBody: 'Updated',
      items: [],
    };
    const updated = wm.updateWindow(affected[0], notesPayload, 'Updated Chart Title');
    expect(updated?.title).toBe('Updated Chart Title');
    expect(chartWin.webContents.send).toHaveBeenCalledWith(
      'window:data-updated',
      expect.objectContaining({ id: affected[0], title: 'Updated Chart Title' })
    );

    // Toggle pin updates alwaysOnTop
    wm.performWindowAction('togglePin', affected[0]);
    expect(wm.getRecord(affected[0])?.pinned).toBe(false);
    expect(chartWin.setAlwaysOnTop).toHaveBeenCalledWith(false, 'floating');

    // Resize window via scale clamps to workArea, and toggleMaximize toggles restore <-> maximise
    const prevW = chartWin.bounds.width;
    wm.applyToolActions([
      { action: 'resize_window', windowId: affected[0], resize: { scale: 2.0 } },
    ]);
    expect(chartWin.bounds.width).toBeGreaterThan(prevW);
    expect(chartWin.bounds.width).toBe(prevW * 2);

    wm.performWindowAction('toggleMaximize', affected[0]);
    expect(chartWin.bounds.width).toBe(580);

    wm.performWindowAction('toggleMaximize', affected[0]);
    expect(chartWin.bounds.width).toBe(1920 - 24);

    // Position window to left-half + pin, then right-half, then Monitor 2, then swap
    wm.applyToolActions([
      {
        action: 'position_window',
        windowId: affected[0],
        position: { zone: 'left-half', pinned: true },
      },
    ]);
    expect(chartWin.bounds.x).toBe(12);
    expect(chartWin.bounds.width).toBeLessThan(1000);
    expect(wm.getRecord(affected[0])?.pinned).toBe(true);

    wm.applyToolActions([
      {
        action: 'position_window',
        windowId: affected[1],
        position: { zone: 'right-half' },
      },
    ]);
    expect(briefWin.bounds.x).toBeGreaterThan(900);

    // Swap exchanges the two windows' bounds
    const leftXBefore = chartWin.bounds.x;
    const rightXBefore = briefWin.bounds.x;
    wm.arrangeWindows('swap');
    expect(chartWin.bounds.x).toBe(rightXBefore);
    expect(briefWin.bounds.x).toBe(leftXBefore);

    // Move window to Monitor 2 (x >= 1920)
    wm.applyToolActions([
      {
        action: 'position_window',
        windowId: affected[0],
        position: { zone: 'left-half', display: 2 },
      },
    ]);
    expect(chartWin.bounds.x).toBeGreaterThanOrEqual(1920);

    // Minimize & focus restore
    wm.performWindowAction('minimize', affected[0]);
    expect(wm.getRecord(affected[0])?.minimized).toBe(true);
    wm.performWindowAction('focus', affected[0]);
    expect(wm.getRecord(affected[0])?.minimized).toBe(false);

    // Cascade offsets windows diagonally
    wm.arrangeWindows('cascade');
    expect(briefWin.bounds.x - chartWin.bounds.x).toBe(38);
    expect(briefWin.bounds.y - chartWin.bounds.y).toBe(34);

    // Close all cleans registry and broadcasts empty list to hub
    const remaining = wm.arrangeWindows('closeAll');
    expect(remaining).toHaveLength(0);
    expect(wm.listRecords()).toHaveLength(0);
    expect(hub.webContents.send).toHaveBeenLastCalledWith('windows:changed', []);
  });
});
