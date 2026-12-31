import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotesPayload, VoxDeskAPI } from '../../types/assistant';

async function loadFreshBridge(): Promise<VoxDeskAPI> {
  vi.resetModules();
  delete window.voxdesk;
  localStorage.clear();
  const mod = await import('../browserPreviewBridge');
  return mod.createBrowserPreviewBridge();
}

describe('voxdeskBridge (browser preview mode)', () => {
  beforeEach(() => {
    localStorage.clear();
    delete window.voxdesk;
  });

  it('spawns, tiles, updates, focuses, pins, minimizes, and closes windows while notifying subscribers', async () => {
    const bridge = await loadFreshBridge();
    expect(bridge.isElectron).toBe(false);

    const listChanges: number[] = [];
    const unsubList = bridge.onWindowsChanged((list) => listChanges.push(list.length));

    // Spawn 2 windows via demo query
    const res = await bridge.ask({
      text: 'Compare solar, wind, gas, and nuclear generation costs',
    });
    expect(res.windows).toHaveLength(2);
    expect(res.affectedWindowIds).toHaveLength(2);
    expect(listChanges.at(-1)).toBe(2);

    const [firstWin, secondWin] = res.windows;
    expect(firstWin.bounds).toBeDefined();
    expect(secondWin.bounds).toBeDefined();

    // Update payload & verify single-window listener
    const updatedIds: string[] = [];
    const unsubSingle = bridge.onWindowDataUpdated((win) => updatedIds.push(win.id));

    const newPayload: NotesPayload = {
      kind: 'notes',
      markdownBody: 'Updated body',
      items: [],
    };
    const updated = await bridge.updateWindowPayload(firstWin.id, newPayload, 'Renamed');
    expect(updated?.title).toBe('Renamed');
    expect(updatedIds).toContain(firstWin.id);

    // Toggle pin
    const afterPin = await bridge.windowAction('togglePin', firstWin.id);
    expect(afterPin.find((w) => w.id === firstWin.id)?.pinned).toBe(false);

    // Minimize & focus restore
    const afterMin = await bridge.windowAction('minimize', firstWin.id);
    expect(afterMin.find((w) => w.id === firstWin.id)?.minimized).toBe(true);

    const afterFocus = await bridge.windowAction('focus', firstWin.id);
    const focused = afterFocus.find((w) => w.id === firstWin.id);
    expect(focused?.minimized).toBe(false);
    // Focus moves window to the top (end) of the stack
    expect(afterFocus.at(-1)?.id).toBe(firstWin.id);

    // Cascade and minimizeAll
    const cascaded = await bridge.arrangeWindows('cascade');
    expect(cascaded[0].bounds?.x).toBe(24);
    expect(cascaded[1].bounds?.x).toBe(56);

    const minimizedAll = await bridge.arrangeWindows('minimizeAll');
    expect(minimizedAll.every((w) => w.minimized)).toBe(true);

    // Close single window
    const afterClose = await bridge.windowAction('close', firstWin.id);
    expect(afterClose).toHaveLength(1);
    expect(await bridge.getWindowById(firstWin.id)).toBeNull();

    // Close all
    const afterCloseAll = await bridge.arrangeWindows('closeAll');
    expect(afterCloseAll).toHaveLength(0);

    unsubList();
    unsubSingle();
  });

  it('persists config to localStorage and recovers cleanly from corrupted JSON', async () => {
    const bridge = await loadFreshBridge();
    const initial = await bridge.getConfig();
    expect(initial.provider).toBe('gemini');

    await bridge.saveConfig({ provider: 'openai', speechRate: 1.25, voiceOutputEnabled: false });

    // Re-import fresh bridge reading persisted config
    vi.resetModules();
    const mod2 = await import('../browserPreviewBridge');
    const bridge2 = mod2.createBrowserPreviewBridge();
    const reloaded = await bridge2.getConfig();
    expect(reloaded.provider).toBe('openai');
    expect(reloaded.speechRate).toBe(1.25);
    expect(reloaded.voiceOutputEnabled).toBe(false);

    // Corrupt localStorage and verify default fallback
    localStorage.setItem('voxdesk.browser.config.v1', '{not-valid-json');
    vi.resetModules();
    const mod3 = await import('../browserPreviewBridge');
    const recovered = await mod3.createBrowserPreviewBridge().getConfig();
    expect(recovered.provider).toBe('gemini');
    expect(recovered.voiceOutputEnabled).toBe(true);
  });

  it('dispatches hotkey listeners on Alt+Space keydown', async () => {
    const bridge = await loadFreshBridge();
    const onHotkey = vi.fn();
    const unsub = bridge.onHotkeyTriggered(onHotkey);

    window.dispatchEvent(new KeyboardEvent('keydown', { altKey: true, code: 'Space' }));
    expect(onHotkey).toHaveBeenCalledTimes(1);

    unsub();
    window.dispatchEvent(new KeyboardEvent('keydown', { altKey: true, code: 'Space' }));
    expect(onHotkey).toHaveBeenCalledTimes(1);
  });

  it('returns window.voxdesk when running inside Electron preload context', async () => {
    vi.resetModules();
    const mockElectronApi = { isElectron: true, platform: 'win32' } as VoxDeskAPI;
    window.voxdesk = mockElectronApi;
    const mod = await import('../voxdeskBridge');
    expect(mod.getVoxDesk()).toBe(mockElectronApi);
  });
});
