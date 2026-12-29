// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const openExternalMock = vi.fn().mockResolvedValue(undefined);
const openPathMock = vi.fn().mockResolvedValue('');
const readTextMock = vi.fn().mockReturnValue('Sample clipboard text from Stevie');

vi.mock('electron', () => ({
  shell: {
    openExternal: openExternalMock,
    openPath: openPathMock,
  },
  clipboard: {
    readText: readTextMock,
  },
  desktopCapturer: {
    getSources: vi.fn().mockResolvedValue([]),
  },
}));

describe('electron/systemTelemetry', () => {
  it('collects live host CPU, memory, uptime, and drive telemetry', async () => {
    const { collectSystemTelemetry } = await import('../systemTelemetry');
    const snap = collectSystemTelemetry();
    expect(snap.hostname.length).toBeGreaterThan(0);
    expect(snap.cpuCores).toBeGreaterThan(0);
    expect(snap.cpuUsagePercent).toBeGreaterThanOrEqual(0);
    expect(snap.cpuUsagePercent).toBeLessThanOrEqual(100);
    expect(snap.memTotalGb).toBeGreaterThan(0);
    expect(snap.memUsagePercent).toBeGreaterThanOrEqual(0);
  });
});

describe('electron/systemControl (safe allowlist)', () => {
  it('validates HTTP/HTTPS URLs and blocks unsafe protocols', async () => {
    const { isSafeHttpUrl, executeSafeSystemCommand } = await import('../systemControl');
    expect(isSafeHttpUrl('https://www.bbc.co.uk/sport')).toBe('https://www.bbc.co.uk/sport');
    expect(isSafeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(isSafeHttpUrl('file:///C:/Windows/System32')).toBeNull();

    const blocked = await executeSafeSystemCommand({
      command: 'open_url',
      target: 'javascript:alert(1)',
    });
    expect(blocked.ok).toBe(false);

    const allowed = await executeSafeSystemCommand({
      command: 'open_url',
      target: 'https://www.bbc.co.uk',
    });
    expect(allowed.ok).toBe(true);
    expect(openExternalMock).toHaveBeenCalledWith('https://www.bbc.co.uk/');
  });

  it('allows safe user folders and rejects arbitrary or unknown apps/folders', async () => {
    const { executeSafeSystemCommand } = await import('../systemControl');

    const okFolder = await executeSafeSystemCommand({
      command: 'open_folder',
      target: 'downloads',
    });
    expect(okFolder.ok).toBe(true);
    expect(openPathMock).toHaveBeenCalled();

    const badFolder = await executeSafeSystemCommand({
      command: 'open_folder',
      target: 'C:\\Windows\\System32',
    });
    expect(badFolder.ok).toBe(false);

    const badApp = await executeSafeSystemCommand({
      command: 'launch_app',
      target: 'rm -rf /',
    });
    expect(badApp.ok).toBe(false);
  });

  it('supports Spotify search deep-link, clipboard reading, file search, and safe window export', async () => {
    const {
      executeSafeSystemCommand,
      exportWindowToDisk,
      findFilesInAllowedFolder,
      readClipboardSafe,
    } = await import('../systemControl');

    // Spotify search URI
    const spot = await executeSafeSystemCommand({
      command: 'spotify_search',
      target: 'spotify:search:Oasis',
    });
    expect(spot.ok).toBe(true);
    expect(openExternalMock).toHaveBeenCalledWith('spotify:search:Oasis');

    // Clipboard read
    expect(readClipboardSafe()).toBe('Sample clipboard text from Stevie');
    const clipRes = await executeSafeSystemCommand({
      command: 'read_clipboard',
      target: 'read',
    });
    expect(clipRes.ok).toBe(true);
    expect(clipRes.message).toContain('Sample clipboard text');

    // Safe folder search blocks non-allowlisted paths
    expect(findFilesInAllowedFolder('C:\\Windows')).toEqual([]);

    // Export window writes Markdown cleanly to temp Desktop folder
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'braga-exp-'));
    const origHomedir = os.homedir;
    vi.spyOn(os, 'homedir').mockReturnValue(tmpHome);
    try {
      const exp = exportWindowToDisk(
        {
          id: 'w-note',
          type: 'notes',
          title: 'Highlands Packing',
          createdAt: 1,
          updatedAt: 1,
          pinned: false,
          minimized: false,
          payload: {
            kind: 'notes',
            summary: 'Weekend trip',
            markdownBody: '',
            items: [{ id: '1', text: 'Waterproof jacket', checked: false, isTask: true }],
          },
        },
        'desktop'
      );
      expect(exp.ok).toBe(true);
      const files = fs.readdirSync(path.join(tmpHome, 'Desktop'));
      expect(files.some((f) => f.startsWith('Highlands-Packing-') && f.endsWith('.md'))).toBe(true);

      // Verify findFilesInAllowedFolder locates the exported .md file
      const found = findFilesInAllowedFolder('desktop', { ext: '.md' });
      expect(found.length).toBe(1);
      expect(found[0].name).toContain('Highlands-Packing-');
    } finally {
      vi.spyOn(os, 'homedir').mockImplementation(origHomedir);
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });
});
