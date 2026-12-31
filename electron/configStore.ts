import { app, safeStorage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { AssistantConfig } from '../src/types/assistant';

interface PersistedConfigFile {
  configVersion?: number;
  provider: AssistantConfig['provider'];
  geminiApiKeyEnc?: string;
  geminiApiKeyPlain?: string;
  geminiModel: string;
  openaiApiKeyEnc?: string;
  openaiApiKeyPlain?: string;
  openaiModel: string;
  lmStudioBaseUrl?: string;
  lmStudioModel?: string;
  voiceOutputEnabled: boolean;
  voiceProfile?: AssistantConfig['voiceProfile'];
  handsFreeVad: boolean;
  confirmBeforeEnact?: boolean;
  webSearchEnabled?: boolean;
  wakeWordEnabled?: boolean;
  alwaysListeningMode?: boolean;
  speechRate: number;
  globalShortcut: string;
  alwaysOnTopHub: boolean;
  bargeInEnabled?: boolean;
  followUpWindowEnabled?: boolean;
  customVocabulary?: string;
  calendarIcsUrl?: string;
  mailProvider?: 'gmail' | 'outlook';
}

export const DEFAULT_ASSISTANT_CONFIG: AssistantConfig = {
  provider: 'lmstudio',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: 'gemini-3.5-flash-lite',
  openaiApiKey: process.env.OPENAI_API_KEY || '',
  openaiModel: 'gpt-4o-mini',
  lmStudioBaseUrl: process.env.LMSTUDIO_BASE_URL || 'http://localhost:1234/v1',
  lmStudioModel: process.env.LMSTUDIO_MODEL || '',
  voiceOutputEnabled: true,
  voiceProfile: 'scottish-local',
  handsFreeVad: true,
  confirmBeforeEnact: false,
  webSearchEnabled: false,
  wakeWordEnabled: true,
  alwaysListeningMode: false,
  speechRate: 1.25,
  globalShortcut: 'Alt+Space',
  alwaysOnTopHub: false,
  bargeInEnabled: true,
  followUpWindowEnabled: true,
  customVocabulary: '',
  calendarIcsUrl: '',
  mailProvider: 'gmail',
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
  if (cachedConfig) return { ...cachedConfig };

  const filePath = getConfigPath();
  if (!fs.existsSync(filePath)) {
    cachedConfig = { ...DEFAULT_ASSISTANT_CONFIG };
    return { ...cachedConfig };
  }

  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as PersistedConfigFile;
    cachedConfig = {
      // Upgrade pre-v4 configs once to active LM Studio local backend
      provider:
        (raw.configVersion ?? 1) >= 4 && raw.provider
          ? raw.provider
          : DEFAULT_ASSISTANT_CONFIG.provider,
      geminiApiKey:
        decryptSecret(raw.geminiApiKeyEnc, raw.geminiApiKeyPlain) ||
        DEFAULT_ASSISTANT_CONFIG.geminiApiKey,
      geminiModel:
        !raw.geminiModel || raw.geminiModel === 'gemini-2.5-flash'
          ? DEFAULT_ASSISTANT_CONFIG.geminiModel
          : raw.geminiModel,
      openaiApiKey:
        decryptSecret(raw.openaiApiKeyEnc, raw.openaiApiKeyPlain) ||
        DEFAULT_ASSISTANT_CONFIG.openaiApiKey,
      openaiModel: raw.openaiModel || DEFAULT_ASSISTANT_CONFIG.openaiModel,
      lmStudioBaseUrl:
        raw.lmStudioBaseUrl || DEFAULT_ASSISTANT_CONFIG.lmStudioBaseUrl,
      lmStudioModel:
        typeof raw.lmStudioModel === 'string'
          ? raw.lmStudioModel
          : DEFAULT_ASSISTANT_CONFIG.lmStudioModel,
      voiceOutputEnabled:
        typeof raw.voiceOutputEnabled === 'boolean'
          ? raw.voiceOutputEnabled
          : DEFAULT_ASSISTANT_CONFIG.voiceOutputEnabled,
      voiceProfile: raw.voiceProfile || DEFAULT_ASSISTANT_CONFIG.voiceProfile,
      // Upgrade pre-v2 configs once so hands-free silence auto-dispatch is active by default
      handsFreeVad:
        typeof raw.handsFreeVad === 'boolean' && (raw.configVersion ?? 1) >= 2
          ? raw.handsFreeVad
          : DEFAULT_ASSISTANT_CONFIG.handsFreeVad,
      confirmBeforeEnact:
        typeof raw.confirmBeforeEnact === 'boolean' && (raw.configVersion ?? 1) >= 7
          ? raw.confirmBeforeEnact
          : DEFAULT_ASSISTANT_CONFIG.confirmBeforeEnact,
      webSearchEnabled:
        typeof raw.webSearchEnabled === 'boolean' && (raw.configVersion ?? 1) >= 3
          ? raw.webSearchEnabled
          : DEFAULT_ASSISTANT_CONFIG.webSearchEnabled,
      wakeWordEnabled:
        typeof raw.wakeWordEnabled === 'boolean' && (raw.configVersion ?? 1) >= 5
          ? raw.wakeWordEnabled
          : DEFAULT_ASSISTANT_CONFIG.wakeWordEnabled,
      alwaysListeningMode:
        typeof raw.alwaysListeningMode === 'boolean'
          ? raw.alwaysListeningMode
          : DEFAULT_ASSISTANT_CONFIG.alwaysListeningMode,
      speechRate:
        typeof raw.speechRate === 'number' && (raw.configVersion ?? 1) >= 6
          ? raw.speechRate
          : DEFAULT_ASSISTANT_CONFIG.speechRate,
      globalShortcut: raw.globalShortcut || DEFAULT_ASSISTANT_CONFIG.globalShortcut,
      alwaysOnTopHub:
        typeof raw.alwaysOnTopHub === 'boolean'
          ? raw.alwaysOnTopHub
          : DEFAULT_ASSISTANT_CONFIG.alwaysOnTopHub,
      bargeInEnabled:
        typeof raw.bargeInEnabled === 'boolean'
          ? raw.bargeInEnabled
          : DEFAULT_ASSISTANT_CONFIG.bargeInEnabled,
      followUpWindowEnabled:
        typeof raw.followUpWindowEnabled === 'boolean'
          ? raw.followUpWindowEnabled
          : DEFAULT_ASSISTANT_CONFIG.followUpWindowEnabled,
      customVocabulary:
        typeof raw.customVocabulary === 'string'
          ? raw.customVocabulary
          : DEFAULT_ASSISTANT_CONFIG.customVocabulary,
      calendarIcsUrl:
        typeof raw.calendarIcsUrl === 'string'
          ? raw.calendarIcsUrl
          : DEFAULT_ASSISTANT_CONFIG.calendarIcsUrl,
      mailProvider:
        raw.mailProvider === 'outlook' || raw.mailProvider === 'gmail'
          ? raw.mailProvider
          : DEFAULT_ASSISTANT_CONFIG.mailProvider,
    };
    return { ...cachedConfig };
  } catch {
    try {
      const bakPath = `${filePath}.corrupt-${Date.now()}.bak`;
      fs.copyFileSync(filePath, bakPath);
    } catch {
      // Ignore backup error
    }
    cachedConfig = { ...DEFAULT_ASSISTANT_CONFIG };
    return { ...cachedConfig };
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
    configVersion: 7,
    provider: next.provider,
    geminiApiKeyEnc: geminiStored.enc,
    geminiApiKeyPlain: geminiStored.plain,
    geminiModel: next.geminiModel,
    openaiApiKeyEnc: openaiStored.enc,
    openaiApiKeyPlain: openaiStored.plain,
    openaiModel: next.openaiModel,
    lmStudioBaseUrl: next.lmStudioBaseUrl,
    lmStudioModel: next.lmStudioModel,
    voiceOutputEnabled: next.voiceOutputEnabled,
    voiceProfile: next.voiceProfile,
    handsFreeVad: next.handsFreeVad,
    confirmBeforeEnact: next.confirmBeforeEnact,
    webSearchEnabled: next.webSearchEnabled,
    wakeWordEnabled: next.wakeWordEnabled,
    alwaysListeningMode: next.alwaysListeningMode,
    speechRate: next.speechRate,
    globalShortcut: next.globalShortcut,
    alwaysOnTopHub: next.alwaysOnTopHub,
    bargeInEnabled: next.bargeInEnabled ?? true,
    followUpWindowEnabled: next.followUpWindowEnabled ?? true,
    customVocabulary: next.customVocabulary || '',
    calendarIcsUrl: next.calendarIcsUrl || '',
    mailProvider: next.mailProvider || 'gmail',
  };

  try {
    const filePath = getConfigPath();
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(persisted, null, 2), 'utf-8');
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    console.error('Failed to save Braga config:', err);
  }

  return { ...next };
}
