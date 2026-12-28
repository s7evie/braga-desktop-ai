import { app, safeStorage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { AssistantConfig } from '../src/types/assistant';

interface PersistedConfigFile {
  provider: AssistantConfig['provider'];
  geminiApiKeyEnc?: string;
  geminiApiKeyPlain?: string;
  geminiModel: string;
  openaiApiKeyEnc?: string;
  openaiApiKeyPlain?: string;
  openaiModel: string;
  voiceOutputEnabled: boolean;
  handsFreeVad: boolean;
  speechRate: number;
  globalShortcut: string;
  alwaysOnTopHub: boolean;
}

export const DEFAULT_ASSISTANT_CONFIG: AssistantConfig = {
  provider: 'gemini',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: 'gemini-2.5-flash',
  openaiApiKey: process.env.OPENAI_API_KEY || '',
  openaiModel: 'gpt-4o-mini',
  voiceOutputEnabled: true,
  handsFreeVad: false,
  speechRate: 1.0,
  globalShortcut: 'Alt+Space',
  alwaysOnTopHub: false,
};

function getConfigPath(): string {
  return path.join(app.getPath('userData'), 'voxdesk-config.json');
}

function encryptSecret(secret: string): { enc?: string; plain?: string } {
  if (!secret) return { plain: '' };
  try {
    if (safeStorage.isEncryptionAvailable()) {
      return { enc: safeStorage.encryptString(secret).toString('base64') };
    }
  } catch {
    // Fall back if OS keyring/DPAPI is unavailable
  }
  return { plain: secret };
}

function decryptSecret(enc?: string, plain?: string): string {
  if (enc) {
    try {
      if (safeStorage.isEncryptionAvailable()) {
        return safeStorage.decryptString(Buffer.from(enc, 'base64'));
      }
    } catch {
      return '';
    }
  }
  return plain || '';
}

let cachedConfig: AssistantConfig | null = null;

export function loadConfig(): AssistantConfig {
  if (cachedConfig) return cachedConfig;

  const filePath = getConfigPath();
  if (!fs.existsSync(filePath)) {
    cachedConfig = { ...DEFAULT_ASSISTANT_CONFIG };
    return cachedConfig;
  }

  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as PersistedConfigFile;
    cachedConfig = {
      provider: raw.provider || DEFAULT_ASSISTANT_CONFIG.provider,
      geminiApiKey:
        decryptSecret(raw.geminiApiKeyEnc, raw.geminiApiKeyPlain) ||
        DEFAULT_ASSISTANT_CONFIG.geminiApiKey,
      geminiModel: raw.geminiModel || DEFAULT_ASSISTANT_CONFIG.geminiModel,
      openaiApiKey:
        decryptSecret(raw.openaiApiKeyEnc, raw.openaiApiKeyPlain) ||
        DEFAULT_ASSISTANT_CONFIG.openaiApiKey,
      openaiModel: raw.openaiModel || DEFAULT_ASSISTANT_CONFIG.openaiModel,
      voiceOutputEnabled:
        typeof raw.voiceOutputEnabled === 'boolean'
          ? raw.voiceOutputEnabled
          : DEFAULT_ASSISTANT_CONFIG.voiceOutputEnabled,
      handsFreeVad:
        typeof raw.handsFreeVad === 'boolean'
          ? raw.handsFreeVad
          : DEFAULT_ASSISTANT_CONFIG.handsFreeVad,
      speechRate:
        typeof raw.speechRate === 'number'
          ? raw.speechRate
          : DEFAULT_ASSISTANT_CONFIG.speechRate,
      globalShortcut: raw.globalShortcut || DEFAULT_ASSISTANT_CONFIG.globalShortcut,
      alwaysOnTopHub:
        typeof raw.alwaysOnTopHub === 'boolean'
          ? raw.alwaysOnTopHub
          : DEFAULT_ASSISTANT_CONFIG.alwaysOnTopHub,
    };
    return cachedConfig;
  } catch {
    cachedConfig = { ...DEFAULT_ASSISTANT_CONFIG };
    return cachedConfig;
  }
}

export function saveConfig(partial: Partial<AssistantConfig>): AssistantConfig {
  const current = loadConfig();
  const next: AssistantConfig = {
    ...current,
    ...partial,
  };
  cachedConfig = next;

  const geminiStored = encryptSecret(next.geminiApiKey);
  const openaiStored = encryptSecret(next.openaiApiKey);

  const persisted: PersistedConfigFile = {
    provider: next.provider,
    geminiApiKeyEnc: geminiStored.enc,
    geminiApiKeyPlain: geminiStored.plain,
    geminiModel: next.geminiModel,
    openaiApiKeyEnc: openaiStored.enc,
    openaiApiKeyPlain: openaiStored.plain,
    openaiModel: next.openaiModel,
    voiceOutputEnabled: next.voiceOutputEnabled,
    handsFreeVad: next.handsFreeVad,
    speechRate: next.speechRate,
    globalShortcut: next.globalShortcut,
    alwaysOnTopHub: next.alwaysOnTopHub,
  };

  try {
    const filePath = getConfigPath();
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(persisted, null, 2), 'utf-8');
  } catch (err) {
    console.error('Failed to save VoxDesk config:', err);
  }

  return next;
}
