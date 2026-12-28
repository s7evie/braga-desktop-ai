import { X } from 'lucide-react';
import { useState } from 'react';
import type { AIProvider, AssistantConfig } from '../../types/assistant';

interface SettingsModalProps {
  config: AssistantConfig;
  isElectron: boolean;
  onSave: (partial: Partial<AssistantConfig>) => Promise<void>;
  onClose: () => void;
}

export function SettingsModal({
  config,
  isElectron,
  onSave,
  onClose,
}: SettingsModalProps) {
  const [provider, setProvider] = useState<AIProvider>(config.provider);
  const [geminiApiKey, setGeminiApiKey] = useState(config.geminiApiKey);
  const [geminiModel, setGeminiModel] = useState(config.geminiModel);
  const [openaiApiKey, setOpenaiApiKey] = useState(config.openaiApiKey);
  const [openaiModel, setOpenaiModel] = useState(config.openaiModel);
  const [voiceOutputEnabled, setVoiceOutputEnabled] = useState(
    config.voiceOutputEnabled
  );
  const [handsFreeVad, setHandsFreeVad] = useState(config.handsFreeVad);
  const [speechRate, setSpeechRate] = useState(config.speechRate);
  const [globalShortcut, setGlobalShortcut] = useState(config.globalShortcut);
  const [alwaysOnTopHub, setAlwaysOnTopHub] = useState(config.alwaysOnTopHub);
  const [saving, setSaving] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    await onSave({
      provider,
      geminiApiKey,
      geminiModel,
      openaiApiKey,
      openaiModel,
      voiceOutputEnabled,
      handsFreeVad,
      speechRate,
      globalShortcut,
      alwaysOnTopHub,
    });
    setSaving(false);
    onClose();
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form
        className="modal-panel"
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSave}
      >
        <div className="modal-header">
          <h2>Braga Tactical AI Configuration</h2>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close settings"
          >
            <X size={15} />
          </button>
        </div>

        <div className="modal-body">
          <div className="field-group">
            <label className="field-label" htmlFor="provider-select">
              Intelligence Provider
            </label>
            <select
              id="provider-select"
              className="field-select"
              value={provider}
              onChange={(e) => setProvider(e.target.value as AIProvider)}
            >
              <option value="gemini">
                Google Gemini (Direct Multimodal Audio + Multi-Window Tools)
              </option>
              <option value="openai">
                OpenAI (Whisper STT + GPT-4o + Neural Speech)
              </option>
              <option value="demo">
                Local Tactical Core (Zero-Key Demo Engine)
              </option>
            </select>
            <span className="field-hint">
              {isElectron
                ? 'API keys are encrypted at rest via Windows DPAPI (Electron safeStorage).'
                : 'If no API key is configured yet, Braga runs on the built-in Local Tactical Core.'}
            </span>
          </div>

          {provider === 'gemini' && (
            <>
              <div className="field-group">
                <label className="field-label" htmlFor="gemini-key-input">
                  Google Gemini API Key
                </label>
                <input
                  id="gemini-key-input"
                  type="password"
                  className="field-input"
                  placeholder="AIzaSy..."
                  value={geminiApiKey}
                  onChange={(e) => setGeminiApiKey(e.target.value)}
                  autoComplete="off"
                />
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="gemini-model-input">
                  Gemini Model
                </label>
                <input
                  id="gemini-model-input"
                  type="text"
                  className="field-input"
                  value={geminiModel}
                  onChange={(e) => setGeminiModel(e.target.value)}
                />
              </div>
            </>
          )}

          {provider === 'openai' && (
            <>
              <div className="field-group">
                <label className="field-label" htmlFor="openai-key-input">
                  OpenAI API Key
                </label>
                <input
                  id="openai-key-input"
                  type="password"
                  className="field-input"
                  placeholder="sk-..."
                  value={openaiApiKey}
                  onChange={(e) => setOpenaiApiKey(e.target.value)}
                  autoComplete="off"
                />
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="openai-model-input">
                  OpenAI Model
                </label>
                <input
                  id="openai-model-input"
                  type="text"
                  className="field-input"
                  value={openaiModel}
                  onChange={(e) => setOpenaiModel(e.target.value)}
                />
              </div>
            </>
          )}

          <div className="toggle-row">
            <div>
              <div style={{ fontSize: 12.5, fontWeight: 500 }}>
                Spoken Voice Responses (TTS)
              </div>
              <div className="field-hint">
                Speak concise 1–2 sentence audio summaries when opening windows
              </div>
            </div>
            <input
              type="checkbox"
              checked={voiceOutputEnabled}
              onChange={(e) => setVoiceOutputEnabled(e.target.checked)}
            />
          </div>

          <div className="toggle-row">
            <div>
              <div style={{ fontSize: 12.5, fontWeight: 500 }}>
                Auto-Dispatch on Silence (VAD)
              </div>
              <div className="field-hint">
                Automatically submit voice command after 1.3s of trailing silence
              </div>
            </div>
            <input
              type="checkbox"
              checked={handsFreeVad}
              onChange={(e) => setHandsFreeVad(e.target.checked)}
            />
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="speech-rate-range">
              Voice Playback Speed ({speechRate.toFixed(2)}x)
            </label>
            <input
              id="speech-rate-range"
              type="range"
              min="0.8"
              max="1.35"
              step="0.05"
              value={speechRate}
              onChange={(e) => setSpeechRate(Number(e.target.value))}
            />
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="shortcut-input">
              Global Summon &amp; Push-to-Talk Shortcut
            </label>
            <input
              id="shortcut-input"
              type="text"
              className="field-input"
              value={globalShortcut}
              onChange={(e) => setGlobalShortcut(e.target.value)}
            />
          </div>

          {isElectron && (
            <div className="toggle-row">
              <div>
                <div style={{ fontSize: 12.5, fontWeight: 500 }}>
                  Pin Braga HUD Above Other Apps
                </div>
                <div className="field-hint">
                  Off (default) keeps Braga as your desktop background display; On floats it above all apps
                </div>
              </div>
              <input
                type="checkbox"
                checked={alwaysOnTopHub}
                onChange={(e) => setAlwaysOnTopHub(e.target.checked)}
              />
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="toolbar-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary-btn" disabled={saving}>
            {saving ? 'Saving…' : 'Save Settings'}
          </button>
        </div>
      </form>
    </div>
  );
}
