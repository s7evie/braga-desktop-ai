import { Check, CornerDownLeft, ExternalLink, Mic, Monitor, Pencil, Square, X } from 'lucide-react';
import { useState } from 'react';
import type {
  AssistantConfig,
  GroundingSource,
  InsightWindowRecord,
  PendingActionProposal,
  SingleWindowAction,
} from '../../types/assistant';

interface AssistantHubProps {
  windows: InsightWindowRecord[];
  config: AssistantConfig;
  isBusy: boolean;
  isListening: boolean;
  speechDetected?: boolean;
  wakeState?: 'off' | 'ready' | 'hearing';
  wakeChecking?: boolean;
  wakeHeardHint?: string | null;
  followUpActive?: boolean;
  isSpeaking: boolean;
  liveTranscript: string;
  waveformBars: number[];
  micError: string | null;
  errorBanner: string | null;
  pendingProposal?: PendingActionProposal | null;
  latestReply: {
    query: string;
    spokenReply: string;
    providerUsed: string;
    latencyMs: number;
    groundingSources?: GroundingSource[];
  } | null;
  onToggleListening: () => void;
  onStopSpeaking: () => void;
  onSendTextCommand: (text: string) => Promise<void>;
  onCaptureScreenAndAsk?: (prompt?: string) => Promise<void>;
  onConfirmProposal?: (proposalId: string) => Promise<void>;
  onCancelProposal?: () => Promise<void>;
  onOpenExternal?: (url: string) => void;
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
      'Compare NVIDIA, AMD, and Intel data centre revenue and gross margins with a chart and research brief',
  },
  {
    id: 'preset-webcam',
    label: 'Live Webcam',
    prompt: 'Open a live webcam window',
  },
  {
    id: 'preset-telemetry',
    label: 'Live PC Telemetry',
    prompt: 'Open live PC telemetry diagnostics',
  },
  {
    id: 'preset-timer',
    label: '5-Min Timer',
    prompt: 'Set a 5 minute timer',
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
  speechDetected = false,
  wakeState = 'off',
  wakeChecking = false,
  wakeHeardHint = null,
  followUpActive = false,
  isSpeaking,
  liveTranscript,
  waveformBars,
  micError,
  errorBanner,
  pendingProposal,
  latestReply,
  onToggleListening,
  onStopSpeaking,
  onSendTextCommand,
  onCaptureScreenAndAsk,
  onConfirmProposal,
  onCancelProposal,
  onOpenExternal,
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

        {onCaptureScreenAndAsk && (
          <button
            id="screen-vision-btn"
            type="button"
            className="toolbar-btn screen-vision-btn"
            disabled={isBusy}
            onClick={() => {
              const prompt = inputText.trim() || undefined;
              if (prompt) setInputText('');
              void onCaptureScreenAndAsk(prompt);
            }}
            title="Capture screen and ask Braga what's on it"
            aria-label="Inspect my screen"
          >
            <Monitor size={15} />
          </button>
        )}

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
              isBusy
                ? 'Transcribing your speech & preparing response…'
                : isListening
                  ? speechDetected
                    ? 'Hearing you… pause briefly to send to Braga'
                    : config.handsFreeVad
                      ? 'Braga is listening… speak now (auto-dispatches when you pause)'
                      : 'Braga is listening… speak your directive or click FINISH'
                  : wakeChecking
                    ? config.alwaysListeningMode
                      ? 'Transcribing your speech & preparing response…'
                      : 'Checking speech for keyword "Braga"…'
                    : wakeState === 'hearing'
                      ? config.alwaysListeningMode || followUpActive
                        ? 'Hearing you… pause briefly to send to Braga'
                        : 'Hearing voice… pause briefly to check for "Braga"'
                      : followUpActive
                        ? 'Follow-up window open (8s) — speak directly without saying "Braga", or say "thanks"'
                        : !config.alwaysListeningMode && wakeHeardHint
                        ? `Heard "${wakeHeardHint}" — include "Braga" to activate`
                        : config.alwaysListeningMode
                          ? 'Always listening — speak any command directly (no keyword needed), or type below'
                          : config.wakeWordEnabled
                            ? 'Say "Braga, …" hands-free, click the mic, or type a command'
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

      {pendingProposal && onConfirmProposal && onCancelProposal && (
        <div className="hub-confirm-bar" role="region" aria-label="Confirm proposed Braga actions">
          <div className="hub-confirm-info">
            <span className="hub-confirm-badge">CONFIRM ACTION</span>
            <div className="hub-confirm-pills">
              {pendingProposal.descriptions.map((desc, idx) => (
                <span key={idx} className="hub-confirm-pill">
                  {desc}
                </span>
              ))}
            </div>
          </div>
          <div className="hub-confirm-actions">
            <button
              id="confirm-enact-btn"
              type="button"
              className="primary-btn"
              disabled={isBusy}
              onClick={() => void onConfirmProposal(pendingProposal.id)}
            >
              <Check size={13} />
              Confirm &amp; Enact
            </button>
            <button
              type="button"
              className="toolbar-btn"
              disabled={isBusy}
              onClick={() => {
                setInputText(pendingProposal.transcript);
                void onCancelProposal();
              }}
              title="Edit your query before running"
            >
              <Pencil size={12} />
              Edit
            </button>
            <button
              id="cancel-enact-btn"
              type="button"
              className="toolbar-btn"
              disabled={isBusy}
              onClick={() => void onCancelProposal()}
            >
              <X size={12} />
              Cancel
            </button>
          </div>
        </div>
      )}

      {latestReply && (
        <div className="hub-reply-strip">
          <div className="hub-reply-text">
            {latestReply.query !== 'SYSTEM BOOT' && (
              <div className="hub-transcript-row">
                <span className="hub-transcript-tag">YOU SAID</span>
                <span className="hub-transcript-quote">
                  “{latestReply.query}”
                </span>
                <span className="hub-reply-meta">
                  [{latestReply.providerUsed.toUpperCase()} · {latestReply.latencyMs}MS]
                </span>
              </div>
            )}
            <div className="hub-braga-row">
              <span className="hub-reply-query">
                BRAGA{latestReply.query === 'SYSTEM BOOT' ? ' // SYSTEM BOOT' : ''}
              </span>
              <span>{latestReply.spokenReply}</span>
            </div>
            {latestReply.groundingSources && latestReply.groundingSources.length > 0 && (
              <div className="hub-sources-row">
                <span className="hub-sources-label">SOURCES:</span>
                {latestReply.groundingSources.slice(0, 4).map((src, idx) => (
                  <button
                    key={idx}
                    type="button"
                    className="hub-source-chip"
                    onClick={() => onOpenExternal?.(src.uri)}
                    title={src.uri}
                  >
                    <ExternalLink size={10} />
                    {src.title.slice(0, 32)}
                  </button>
                ))}
              </div>
            )}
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
