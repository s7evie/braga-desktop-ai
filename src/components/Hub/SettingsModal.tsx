import { Eye, EyeOff, RefreshCw, Volume2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type {
  AIProvider,
  AssistantConfig,
  VoiceProfile,
} from '../../types/assistant';

interface SettingsModalProps {
  config: AssistantConfig;
  isElectron: boolean;
  onSave: (partial: Partial<AssistantConfig>) => Promise<void>;
  onListLmStudioModels?: (baseUrl?: string) => Promise<string[]>;
  onTestVoice?: (voiceProfile: VoiceProfile, speechRate: number) => Promise<void>;
  onClose: () => void;
}

export function SettingsModal({
  config,
  isElectron,
  onSave,
  onListLmStudioModels,
  onTestVoice,
  onClose,
}: SettingsModalProps) {
  const [provider, setProvider] = useState<AIProvider>(config.provider);
  const [geminiApiKey, setGeminiApiKey] = useState(config.geminiApiKey);
  const [geminiModel, setGeminiModel] = useState(config.geminiModel);
  const [openaiApiKey, setOpenaiApiKey] = useState(config.openaiApiKey);
  const [openaiModel, setOpenaiModel] = useState(config.openaiModel);
  const [lmStudioBaseUrl, setLmStudioBaseUrl] = useState(
    config.lmStudioBaseUrl || 'http://localhost:1234/v1'
  );
  const [lmStudioModel, setLmStudioModel] = useState(config.lmStudioModel || '');
  const [detectedModels, setDetectedModels] = useState<string[]>([]);
  const [detectError, setDetectError] = useState<string | null>(null);
  const [detecting, setDetecting] = useState(false);
  const [voiceOutputEnabled, setVoiceOutputEnabled] = useState(
    config.voiceOutputEnabled
  );
  const [voiceProfile, setVoiceProfile] = useState<VoiceProfile>(
    config.voiceProfile || 'scottish-local'
  );
  const [handsFreeVad, setHandsFreeVad] = useState(config.handsFreeVad);
  const [confirmBeforeEnact, setConfirmBeforeEnact] = useState(
    config.confirmBeforeEnact
  );
  const [webSearchEnabled, setWebSearchEnabled] = useState(
    config.webSearchEnabled
  );
  const [wakeWordEnabled, setWakeWordEnabled] = useState(
    config.wakeWordEnabled
  );
  const [alwaysListeningMode, setAlwaysListeningMode] = useState(
    config.alwaysListeningMode
  );
  const [speechRate, setSpeechRate] = useState(config.speechRate);
  const [globalShortcut, setGlobalShortcut] = useState(config.globalShortcut);
  const [alwaysOnTopHub, setAlwaysOnTopHub] = useState(config.alwaysOnTopHub);
  const [bargeInEnabled, setBargeInEnabled] = useState(
    config.bargeInEnabled !== false
  );
  const [followUpWindowEnabled, setFollowUpWindowEnabled] = useState(
    config.followUpWindowEnabled !== false
  );
  const [customVocabulary, setCustomVocabulary] = useState(
    config.customVocabulary || ''
  );
  const [calendarIcsUrl, setCalendarIcsUrl] = useState(config.calendarIcsUrl || '');
  const [mailProvider, setMailProvider] = useState<'gmail' | 'outlook'>(
    config.mailProvider === 'outlook' ? 'outlook' : 'gmail'
  );
  const [saving, setSaving] = useState(false);
  const [testingVoice, setTestingVoice] = useState(false);
  const [showKey, setShowKey] = useState(false);

  const trimmedGeminiKey = geminiApiKey.trim();
  const geminiKeyFormatWarning =
    trimmedGeminiKey.length > 0 && !/^(AIza|AQ\.)/.test(trimmedGeminiKey)
      ? 'Google Gemini API keys normally start with "AIza..." or "AQ....". Use the Copy icon in Google AI Studio rather than copying the shortened label or project ID.'
      : null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    await onSave({
      provider,
      geminiApiKey,
      geminiModel,
      openaiApiKey,
      openaiModel,
      lmStudioBaseUrl,
      lmStudioModel,
      voiceOutputEnabled,
      voiceProfile,
      handsFreeVad,
      confirmBeforeEnact,
      webSearchEnabled,
      wakeWordEnabled,
      alwaysListeningMode,
      speechRate,
      globalShortcut,
      alwaysOnTopHub,
      bargeInEnabled,
      followUpWindowEnabled,
      customVocabulary,
      calendarIcsUrl,
      mailProvider,
    });
    setSaving(false);
    onClose();
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      className="modal-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Braga Tactical AI Configuration"
    >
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
              <option value="lmstudio">
                LM Studio (100% Local Offline LLM + Local Whisper STT)
              </option>
              <option value="gemini">
                Google Gemini (Cloud Multimodal Audio + Multi-Window Tools)
              </option>
              <option value="openai">
                OpenAI (Whisper STT + GPT-4o + Cloud Speech)
              </option>
              <option value="demo">
                Local Tactical Core (Zero-Key Demo Engine)
              </option>
            </select>
            <span className="field-hint">
              {provider === 'lmstudio'
                ? '100% local & free: Local Whisper STT -> LM Studio LLM -> Local Scottish Piper TTS.'
                : isElectron
                  ? 'API keys are encrypted at rest via Windows DPAPI (Electron safeStorage).'
                  : 'If no API key is configured yet, Braga runs on the built-in Local Tactical Core.'}
            </span>
          </div>

          {provider === 'lmstudio' && (
            <>
              <div className="field-group">
                <label className="field-label" htmlFor="lmstudio-url-input">
                  LM Studio Local Server URL
                </label>
                <input
                  id="lmstudio-url-input"
                  type="text"
                  className="field-input"
                  placeholder="http://localhost:1234/v1"
                  value={lmStudioBaseUrl}
                  onChange={(e) => setLmStudioBaseUrl(e.target.value)}
                />
              </div>
              <div className="field-group">
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                  }}
                >
                  <label className="field-label" htmlFor="lmstudio-model-input">
                    LM Studio Model (leave blank to auto-detect)
                  </label>
                  {onListLmStudioModels && (
                    <button
                      type="button"
                      className="toolbar-btn"
                      disabled={detecting}
                      onClick={async () => {
                        setDetecting(true);
                        setDetectError(null);
                        try {
                          const list = await onListLmStudioModels(lmStudioBaseUrl);
                          setDetectedModels(list);
                          if (list.length > 0 && !lmStudioModel.trim()) {
                            setLmStudioModel(list[0]);
                          }
                        } catch (err) {
                          setDetectError(
                            err instanceof Error ? err.message : String(err)
                          );
                        } finally {
                          setDetecting(false);
                        }
                      }}
                    >
                      <RefreshCw size={12} />
                      {detecting ? 'Detecting…' : 'Detect Models'}
                    </button>
                  )}
                </div>
                <input
                  id="lmstudio-model-input"
                  type="text"
                  className="field-input"
                  placeholder="Auto-detect loaded LM Studio model"
                  value={lmStudioModel}
                  onChange={(e) => setLmStudioModel(e.target.value)}
                />
                {detectedModels.length > 0 && (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                    {detectedModels.map((m) => (
                      <button
                        key={m}
                        type="button"
                        className="preset-chip"
                        onClick={() => setLmStudioModel(m)}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                )}
                {detectError && (
                  <span className="field-hint" style={{ color: '#ff6b78' }}>
                    {detectError}
                  </span>
                )}
              </div>
            </>
          )}

          {provider === 'gemini' && (
            <>
              <div className="field-group">
                <label className="field-label" htmlFor="gemini-key-input">
                  Google Gemini API Key
                </label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    id="gemini-key-input"
                    type={showKey ? 'text' : 'password'}
                    className="field-input"
                    style={{ flex: 1 }}
                    placeholder="AIzaSy... or AQ...."
                    value={geminiApiKey}
                    onChange={(e) => setGeminiApiKey(e.target.value)}
                    autoComplete="off"
                  />
                  <button
                    type="button"
                    className="toolbar-btn"
                    onClick={() => setShowKey((v) => !v)}
                    title={showKey ? 'Hide API key' : 'Show API key'}
                    aria-label={showKey ? 'Hide API key' : 'Show API key'}
                  >
                    {showKey ? <EyeOff size={13} /> : <Eye size={13} />}
                  </button>
                </div>
                {geminiKeyFormatWarning && (
                  <span
                    className="field-hint"
                    style={{ color: '#ff6b78' }}
                    role="alert"
                  >
                    {geminiKeyFormatWarning}
                  </span>
                )}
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
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    id="openai-key-input"
                    type={showKey ? 'text' : 'password'}
                    className="field-input"
                    style={{ flex: 1 }}
                    placeholder="sk-..."
                    value={openaiApiKey}
                    onChange={(e) => setOpenaiApiKey(e.target.value)}
                    autoComplete="off"
                  />
                  <button
                    type="button"
                    className="toolbar-btn"
                    onClick={() => setShowKey((v) => !v)}
                    title={showKey ? 'Hide API key' : 'Show API key'}
                    aria-label={showKey ? 'Hide API key' : 'Show API key'}
                  >
                    {showKey ? <EyeOff size={13} /> : <Eye size={13} />}
                  </button>
                </div>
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
                Speak concise 1–2 sentence audio summaries in UK English when opening windows
              </div>
            </div>
            <input
              type="checkbox"
              checked={voiceOutputEnabled}
              onChange={(e) => setVoiceOutputEnabled(e.target.checked)}
            />
          </div>

          <div className="field-group">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <label className="field-label" htmlFor="voice-profile-select">
                Voice Accent &amp; Engine (UK English)
              </label>
              {onTestVoice && (
                <button
                  type="button"
                  className="toolbar-btn"
                  disabled={testingVoice}
                  onClick={async () => {
                    setTestingVoice(true);
                    try {
                      await onTestVoice(voiceProfile, speechRate);
                    } finally {
                      setTestingVoice(false);
                    }
                  }}
                >
                  <Volume2 size={12} />
                  {testingVoice ? 'Synthesising…' : 'Test Voice'}
                </button>
              )}
            </div>
            <select
              id="voice-profile-select"
              className="field-select"
              value={voiceProfile}
              onChange={(e) => setVoiceProfile(e.target.value as VoiceProfile)}
            >
              <option value="scottish-local">
                Scottish Neural — Alba (Local Offline, Free)
              </option>
              <option value="scottish-cloud">
                Cloud Scottish Neural (Gemini / OpenAI Accent)
              </option>
              <option value="system-uk">
                System UK English (Windows SpeechSynthesis)
              </option>
            </select>
            <span className="field-hint">
              Alba runs locally via Piper ONNX with zero API cost and falls back to UK English speech if unavailable.
            </span>
          </div>

          <div className="toggle-row">
            <div>
              <div style={{ fontSize: 12.5, fontWeight: 500 }}>
                Auto-Dispatch on Silence (VAD)
              </div>
              <div className="field-hint">
                Automatically submit voice command after 1.2s of trailing silence
              </div>
            </div>
            <input
              type="checkbox"
              checked={handsFreeVad}
              onChange={(e) => setHandsFreeVad(e.target.checked)}
            />
          </div>

          <div className="toggle-row">
            <div>
              <div style={{ fontSize: 12.5, fontWeight: 500 }}>
                Confirm Before Enacting Actions
              </div>
              <div className="field-hint">
                Preview proposed windows or desktop commands and ask for confirmation before running
              </div>
            </div>
            <input
              type="checkbox"
              checked={confirmBeforeEnact}
              onChange={(e) => setConfirmBeforeEnact(e.target.checked)}
            />
          </div>

          <div className="toggle-row">
            <div>
              <div style={{ fontSize: 12.5, fontWeight: 500 }}>
                Live Google Search Grounding (Gemini)
              </div>
              <div className="field-hint">
                Allow Gemini to search the live web (requires Search Grounding quota; auto-falls back if rate-limited)
              </div>
            </div>
            <input
              type="checkbox"
              checked={webSearchEnabled}
              onChange={(e) => setWebSearchEnabled(e.target.checked)}
            />
          </div>

          <div className="toggle-row">
            <div>
              <div style={{ fontSize: 12.5, fontWeight: 500 }}>
                Hands-Free Keyword (“Braga”)
              </div>
              <div className="field-hint">
                Listen offline for “Braga” without pressing any shortcut key (ignores unrelated speech)
              </div>
            </div>
            <input
              type="checkbox"
              checked={wakeWordEnabled}
              onChange={(e) => {
                const next = e.target.checked;
                setWakeWordEnabled(next);
                if (!next) setAlwaysListeningMode(false);
              }}
            />
          </div>

          <div className="toggle-row">
            <div>
              <div style={{ fontSize: 12.5, fontWeight: 500 }}>
                Always Listening (No Keyword Required)
              </div>
              <div className="field-hint">
                Off: say “Braga” first. On: enact every spoken command directly without saying “Braga” (auto-pauses while Braga speaks)
              </div>
            </div>
            <input
              type="checkbox"
              aria-label="Always Listening (No Keyword Required)"
              checked={alwaysListeningMode}
              onChange={(e) => {
                const next = e.target.checked;
                setAlwaysListeningMode(next);
                if (next) setWakeWordEnabled(true);
              }}
            />
          </div>

          <div className="toggle-row">
            <div>
              <div style={{ fontSize: 12.5, fontWeight: 500 }}>
                Voice Barge-In (Interrupt Mid-Sentence)
              </div>
              <div className="field-hint">
                Start speaking while Braga is talking to immediately stop playback and issue a new directive
              </div>
            </div>
            <input
              type="checkbox"
              aria-label="Voice Barge-In (Interrupt Mid-Sentence)"
              checked={bargeInEnabled}
              onChange={(e) => setBargeInEnabled(e.target.checked)}
            />
          </div>

          <div className="toggle-row">
            <div>
              <div style={{ fontSize: 12.5, fontWeight: 500 }}>
                8-Second Follow-Up Listening Window
              </div>
              <div className="field-hint">
                After Braga answers in Keyword mode, stay listening briefly for follow-ups without repeating “Braga”
              </div>
            </div>
            <input
              type="checkbox"
              aria-label="8-Second Follow-Up Listening Window"
              checked={followUpWindowEnabled}
              onChange={(e) => setFollowUpWindowEnabled(e.target.checked)}
            />
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="custom-vocab-input">
              Custom Whisper Vocabulary (Optional)
            </label>
            <input
              id="custom-vocab-input"
              type="text"
              className="field-input"
              placeholder="e.g. Amandaland, Tynecastle, Claudio Braga, Hibs"
              value={customVocabulary}
              onChange={(e) => setCustomVocabulary(e.target.value)}
            />
            <span className="field-hint">
              Comma-separated names, Scottish places, or TV shows to boost offline speech recognition accuracy.
            </span>
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="speech-rate-range">
              Voice Playback Speed ({speechRate.toFixed(2)}x)
            </label>
            <input
              id="speech-rate-range"
              type="range"
              min="0.8"
              max="1.5"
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

          <div className="field-group">
            <label className="field-label" htmlFor="calendar-ics-input">
              Calendar Feed URL / Local .ics Path (Optional)
            </label>
            <input
              id="calendar-ics-input"
              type="text"
              className="field-input"
              placeholder="Private Google / Outlook .ics URL or local file path"
              value={calendarIcsUrl}
              onChange={(e) => setCalendarIcsUrl(e.target.value)}
            />
            <span className="field-hint">
              Paste a private .ics link to ask “What meetings do I have today?” directly by voice.
            </span>
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="mail-provider-select">
              Preferred Webmail (Email Shortcuts)
            </label>
            <select
              id="mail-provider-select"
              className="field-select"
              value={mailProvider}
              onChange={(e) =>
                setMailProvider(e.target.value as 'gmail' | 'outlook')
              }
            >
              <option value="gmail">Gmail (mail.google.com)</option>
              <option value="outlook">Outlook (outlook.live.com)</option>
            </select>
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
