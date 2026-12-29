// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let tempUserDataDir = '';

vi.mock('electron', () => ({
  app: {
    getPath: vi.fn(() => tempUserDataDir),
  },
}));

describe('electron/historyStore (JSONL transcript persistence)', () => {
  beforeEach(() => {
    tempUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'braga-history-test-'));
    vi.resetModules();
  });

  afterEach(() => {
    if (tempUserDataDir && fs.existsSync(tempUserDataDir)) {
      fs.rmSync(tempUserDataDir, { recursive: true, force: true });
    }
  });

  it('appends and reloads exchange and wake-ignored entries across restarts', async () => {
    const store1 = await import('../historyStore');
    expect(store1.loadTranscriptHistory()).toEqual([]);

    store1.appendTranscriptEntry({
      kind: 'exchange',
      transcript: 'show me PC telemetry',
      spokenReply: 'Bringing up your live PC telemetry, Stevie.',
      providerUsed: 'lmstudio',
      latencyMs: 142,
      actionsSummary: ['Open PC Telemetry: Live PC Telemetry'],
    });
    store1.appendTranscriptEntry({
      kind: 'wake_ignored',
      transcript: 'passing comment in room',
      providerUsed: 'lmstudio',
      latencyMs: 98,
    });

    const filePath = store1.getHistoryFilePath();
    expect(fs.existsSync(filePath)).toBe(true);

    // Inject a corrupt line to confirm graceful recovery
    fs.appendFileSync(filePath, 'NOT VALID JSON\n', 'utf-8');

    vi.resetModules();
    const store2 = await import('../historyStore');
    const reloaded = store2.loadTranscriptHistory();
    expect(reloaded).toHaveLength(2);
    expect(reloaded[0].transcript).toBe('show me PC telemetry');
    expect(reloaded[0].actionsSummary).toEqual(['Open PC Telemetry: Live PC Telemetry']);
    expect(reloaded[1].kind).toBe('wake_ignored');
  });

  it('clears the persisted JSONL log file cleanly', async () => {
    const store = await import('../historyStore');
    store.appendTranscriptEntry({
      kind: 'exchange',
      transcript: 'open BBC Sport',
      spokenReply: 'Opening BBC Sport for you, Stevie.',
    });
    expect(store.loadTranscriptHistory()).toHaveLength(1);

    store.clearTranscriptHistory();
    expect(store.loadTranscriptHistory()).toEqual([]);
    expect(fs.existsSync(store.getHistoryFilePath())).toBe(false);
  });

  it('appends, reloads, and clears UAT window/webview diagnostic events', async () => {
    const store = await import('../historyStore');
    store.appendUatEvent('window', 'actions_enacted', { windowCount: 2 });
    store.appendUatEvent('webview', 'image_loaded', { naturalWidth: 1920, naturalHeight: 1080 });

    const events = store.loadUatEvents();
    expect(events).toHaveLength(2);
    expect(events[0].category).toBe('window');
    expect(events[1].event).toBe('image_loaded');

    store.clearUatEvents();
    expect(store.loadUatEvents()).toEqual([]);
  });
});
