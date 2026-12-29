// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let tempUserDataDir = '';
let encryptionEnabled = true;

vi.mock('electron', () => ({
  app: {
    getPath: vi.fn(() => tempUserDataDir),
  },
  safeStorage: {
    isEncryptionAvailable: vi.fn(() => encryptionEnabled),
    encryptString: vi.fn((secret: string) => Buffer.from(`ENC:${secret}`, 'utf-8')),
    decryptString: vi.fn((buf: Buffer) => {
      const str = buf.toString('utf-8');
      return str.startsWith('ENC:') ? str.slice(4) : str;
    }),
  },
}));

describe('electron/configStore', () => {
  beforeEach(() => {
    tempUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'braga-config-test-'));
    encryptionEnabled = true;
    vi.resetModules();
  });

  afterEach(() => {
    if (tempUserDataDir && fs.existsSync(tempUserDataDir)) {
      fs.rmSync(tempUserDataDir, { recursive: true, force: true });
    }
  });

  it('loads defaults when no config file exists yet', async () => {
    const { loadConfig, DEFAULT_ASSISTANT_CONFIG } = await import('../configStore');
    const cfg = loadConfig();
    expect(cfg).toEqual(DEFAULT_ASSISTANT_CONFIG);
  });

  it('encrypts API keys via safeStorage on disk and decrypts them on reload', async () => {
    const store1 = await import('../configStore');
    store1.saveConfig({
      provider: 'openai',
      geminiApiKey: 'AIza-my-gemini-key',
      openaiApiKey: 'sk-my-openai-key',
      speechRate: 1.2,
      handsFreeVad: true,
    });

    const configPath = path.join(tempUserDataDir, 'voxdesk-config.json');
    expect(fs.existsSync(configPath)).toBe(true);

    // Raw file on disk must NOT contain plaintext keys when encryption is available
    const rawText = fs.readFileSync(configPath, 'utf-8');
    expect(rawText).not.toContain('AIza-my-gemini-key');
    expect(rawText).not.toContain('sk-my-openai-key');
    const rawJson = JSON.parse(rawText) as Record<string, unknown>;
    expect(typeof rawJson.geminiApiKeyEnc).toBe('string');
    expect(typeof rawJson.openaiApiKeyEnc).toBe('string');

    // Fresh module reload decrypts secrets back cleanly
    vi.resetModules();
    const store2 = await import('../configStore');
    const reloaded = store2.loadConfig();
    expect(reloaded.provider).toBe('openai');
    expect(reloaded.geminiApiKey).toBe('AIza-my-gemini-key');
    expect(reloaded.openaiApiKey).toBe('sk-my-openai-key');
    expect(reloaded.speechRate).toBe(1.2);
    expect(reloaded.handsFreeVad).toBe(true);
  });

  it('falls back to plaintext storage when OS encryption is unavailable', async () => {
    encryptionEnabled = false;
    const store1 = await import('../configStore');
    store1.saveConfig({ geminiApiKey: 'AIza-plain-fallback' });

    const configPath = path.join(tempUserDataDir, 'voxdesk-config.json');
    const rawJson = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as Record<string, unknown>;
    expect(rawJson.geminiApiKeyPlain).toBe('AIza-plain-fallback');
    expect(rawJson.geminiApiKeyEnc).toBeUndefined();

    vi.resetModules();
    const store2 = await import('../configStore');
    expect(store2.loadConfig().geminiApiKey).toBe('AIza-plain-fallback');
  });

  it('recovers gracefully with defaults when config JSON is corrupted', async () => {
    const configPath = path.join(tempUserDataDir, 'voxdesk-config.json');
    fs.writeFileSync(configPath, '{{broken json', 'utf-8');

    const { loadConfig, DEFAULT_ASSISTANT_CONFIG } = await import('../configStore');
    expect(loadConfig()).toEqual(DEFAULT_ASSISTANT_CONFIG);
  });
});
