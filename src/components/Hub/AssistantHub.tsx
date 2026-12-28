import { CornerDownLeft, Mic, Square, X } from 'lucide-react';
import { useState } from 'react';
import type {
  AssistantConfig,
  InsightWindowRecord,
  SingleWindowAction,
} from '../../types/assistant';

interface AssistantHubProps {
  windows: InsightWindowRecord[];
  config: AssistantConfig;
  isBusy: boolean;
  isListening: boolean;
  isSpeaking: boolean;
  liveTranscript: string;
  waveformBars: number[];
  micError: string | null;
  errorBanner: string | null;
  latestReply: {
    query: string;
    spokenReply: string;
    providerUsed: string;
    latencyMs: number;
  } | null;
  onToggleListening: () => void;
  onStopSpeaking: () => void;
  onSendTextCommand: (text: string) => Promise<void>;
  onDismissError: () => void;
  onWindowAction: (action: SingleWindowAction, id: string) => void;
}

const VOICE_PRESETS = [
  {
    id: 'preset-energy',
    label: 'Energy LCOE Chart + Brief',
    prompt:
      'Compare solar, wind, gas, and nuclear generation costs and open a chart with key trade-offs',
  },
  {
    id: 'preset-semiconductors',
    label: 'NVIDIA vs AMD Margins',
    prompt:
      'Compare NVIDIA, AMD, and Intel data center revenue and gross margins with a chart and research brief',
  },
  {
    id: 'preset-code',
    label: 'Realtime Voice Stream Code',
    prompt:
      'Show me a TypeScript realtime voice WebSocket stream controller with architecture notes',
  },
  {
    id: 'preset-notes',
    label: 'Tactical Action Scratchpad',
    prompt: 'Open a notes window with an action checklist for my week',
  },
];

export function AssistantHub({
  windows,
  config,
  isBusy,
  isListening,
  isSpeaking,
  liveTranscript,
  waveformBars,
  micError,
  errorBanner,
  latestReply,
  onToggleListening,
  onStopSpeaking,
  onSendTextCommand,
  onDismissError,
  onWindowAction,
}: AssistantHubProps) {
  const [inputText, setInputText] = useState('');

  const handleDispatchText = async (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed || isBusy) return;
    setInputText('');
    await onSendTextCommand(trimmed);
  };

  return (
    <section className="hub-shell" aria-label="Braga Voice Directive Console">
      <div className="hub-command-row">
        <button
          id="voice-mic-trigger-btn"
          type="button"
          className={`mic-trigger-btn ${isListening ? 'active' : ''}`}
          onClick={onToggleListening}
          title={
            isListening
              ? 'Stop listening and transmit directive to Braga'
              : `Initiate voice directive (${config.globalShortcut || 'Alt+Space'})`
          }
          aria-label={isListening ? 'Stop voice capture' : 'Start voice capture'}
        >
          {isListening ? <Square size={16} /> : <Mic size={18} />}
        </button>

        <div
          className={`waveform-box ${
            isListening ? 'active' : isSpeaking ? 'speaking' : ''
          }`}
          aria-hidden="true"
          title="Braga voice telemetry"
        >
          {waveformBars.map((val, idx) => {
            const barH = isSpeaking
              ? 7 + ((idx * 7) % 18)
              : Math.round(4 + val * 24);
            return (
              <span
                key={idx}
                className="waveform-bar"
                style={{ height: `${barH}px` }}
              />
            );
          })}
        </div>

        <div className="command-input-wrap">
          <input
            id="voice-command-input"
            type="text"
            className="command-input"
            placeholder={
              isListening
                ? 'Braga is listening… speak your directive or click FINISH'
                : 'Issue voice directive to Braga, or type command — e.g., "Compare NVIDIA, AMD, and Intel margins"'
            }
            value={isListening ? liveTranscript : inputText}
            onChange={(e) => {
              if (!isListening) setInputText(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !isListening) {
                void handleDispatchText(inputText);
              }
            }}
            disabled={isBusy}
          />
          <button
            id="voice-command-submit-btn"
            type="button"
            className="command-submit-btn"
            disabled={isBusy || (!isListening && !inputText.trim())}
            onClick={() => {
              if (isListening) {
                onToggleListening();
              } else {
                void handleDispatchText(inputText);
              }
            }}
          >
            {isListening ? 'FINISH' : isBusy ? 'SYNC…' : 'DIRECT'}
            <CornerDownLeft size={12} />
          </button>
        </div>
      </div>

      {/* Quick Tactical Directives */}
      <div className="hub-subbar">
        <div className="preset-chips">
          {VOICE_PRESETS.map((preset) => (
            <button
              id={preset.id}
              key={preset.id}
              type="button"
              className="preset-chip"
              onClick={() => void handleDispatchText(preset.prompt)}
              disabled={isBusy}
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      {(micError || errorBanner) && (
        <div className="error-toast" role="status">
          <span>{micError || errorBanner}</span>
          <button
            type="button"
            className="icon-btn"
            onClick={onDismissError}
            style={{ width: 20, height: 20 }}
          >
            <X size={12} />
          </button>
        </div>
      )}

      {latestReply && (
        <div className="hub-reply-strip">
          <div className="hub-reply-text">
            <span className="hub-reply-query">
              BRAGA // “{latestReply.query}” [{latestReply.providerUsed.toUpperCase()} ·{' '}
              {latestReply.latencyMs}MS]
            </span>
            {latestReply.spokenReply}
          </div>
          {isSpeaking && (
            <button
              type="button"
              className="toolbar-btn"
              onClick={onStopSpeaking}
            >
              MUTE TX
            </button>
          )}
        </div>
      )}

      {windows.length > 0 && (
        <nav className="hub-window-dock" aria-label="Active Braga insight windows">
          <span className="dock-label">MATRIX</span>
          {windows.map((win) => (
            <div
              key={win.id}
              className={`dock-window-pill ${win.minimized ? 'minimized' : ''}`}
              onClick={() => onWindowAction('focus', win.id)}
              title={
                win.minimized
                  ? `Restore "${win.title}"`
                  : `Focus "${win.title}"`
              }
            >
              <span className={`window-type-badge ${win.type}`}>
                {win.type === 'research' ? 'brief' : win.type}
              </span>
              <span className="dock-pill-title">{win.title}</span>
              <button
                type="button"
                className="dock-pill-close"
                onClick={(e) => {
                  e.stopPropagation();
                  onWindowAction('close', win.id);
                }}
                aria-label={`Close ${win.title}`}
              >
                <X size={12} />
              </button>
            </div>
          ))}
        </nav>
      )}
    </section>
  );
}
