// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

const openExternalMock = vi.fn().mockResolvedValue(undefined);
const openPathMock = vi.fn().mockResolvedValue('');

vi.mock('electron', () => ({
  shell: {
    openExternal: openExternalMock,
    openPath: openPathMock,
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
});
