import {
  Brain,
  Ear,
  Layers,
  LayoutGrid,
  Minus,
  Settings,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type {
  ArrangeMode,
  AssistantConfig,
  SystemTelemetrySnapshot,
} from '../../types/assistant';

export type BragaCoreState = 'standby' | 'listening' | 'synthesizing' | 'speaking';

interface BragaDesktopHUDProps {
  coreState: BragaCoreState;
  waveformBars: number[];
  windowCount: number;
  hasVisibleWindows: boolean;
  config: AssistantConfig;
  isElectron: boolean;
  latestLatencyMs?: number;
  telemetry?: SystemTelemetrySnapshot | null;
  historyCount?: number;
  onToggleVoice: () => void;
  onToggleWakeWord?: () => void;
  onOpenHistory?: () => void;
  onArrangeWindows: (mode: ArrangeMode) => void;
  onToggleMute: () => void;
  onOpenSettings: () => void;
  onHubControl?: (action: 'minimize' | 'toggleMaximize' | 'close') => void;
}

export function BragaDesktopHUD({
  coreState,
  waveformBars,
  windowCount,
  hasVisibleWindows,
  config,
  isElectron,
  latestLatencyMs,
  telemetry,
  historyCount = 0,
  onToggleVoice,
  onToggleWakeWord,
  onOpenHistory,
  onArrangeWindows,
  onToggleMute,
  onOpenSettings,
  onHubControl,
}: BragaDesktopHUDProps) {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(new Date());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const timeString = useMemo(
    () =>
      now.toLocaleTimeString('en-GB', {
        hour12: false,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
    [now]
  );

  const dateString = useMemo(
    () =>
      now
        .toLocaleDateString('en-GB', {
          weekday: 'short',
          day: '2-digit',
          month: 'short',
          year: 'numeric',
        })
        .toUpperCase(),
    [now]
  );

  // Precompute 72 outer azimuth degree ticks around r=230
  const azimuthTicks = useMemo(() => {
    return Array.from({ length: 72 }, (_, idx) => {
      const deg = idx * 5;
      const rad = (deg * Math.PI) / 180;
      const isMajor = deg % 30 === 0;
      const isMid = deg % 15 === 0;
      const rInner = isMajor ? 216 : isMid ? 221 : 225;
      const rOuter = 231;
      return {
        deg,
        isMajor,
        x1: 270 + Math.cos(rad) * rInner,
        y1: 270 + Math.sin(rad) * rInner,
        x2: 270 + Math.cos(rad) * rOuter,
        y2: 270 + Math.sin(rad) * rOuter,
        lx: 270 + Math.cos(rad) * 204,
        ly: 270 + Math.sin(rad) * 204,
      };
    });
  }, []);

  const uplinkLabel =
    config.provider === 'lmstudio'
      ? 'LM STUDIO LOCAL UPLINK'
      : config.provider === 'gemini' && config.geminiApiKey.trim()
        ? 'GEMINI NEURAL UPLINK'
        : config.provider === 'openai' && config.openaiApiKey.trim()
          ? 'OPENAI NEURAL UPLINK'
          : 'LOCAL TACTICAL CORE';

  const stateReadout =
    coreState === 'listening'
      ? 'VOICE UPLINK ACTIVE'
      : coreState === 'synthesizing'
        ? 'PROCESSING DIRECTIVE'
        : coreState === 'speaking'
          ? 'AUDIO TRANSMISSION'
          : config.alwaysListeningMode
            ? 'ALWAYS LISTENING'
            : config.wakeWordEnabled
              ? 'STANDBY // SAY "BRAGA"'
              : 'ONLINE // STANDBY';

  return (
    <div className="braga-hud-backdrop">
      {/* Top Tactical Perimeter Header */}
      <header className={`braga-hud-header ${isElectron ? 'drag-region' : ''}`}>
        <div className="braga-telemetry-left">
          <div className="braga-corner-bracket" aria-hidden="true" />
          <div>
            <div className="braga-sys-title">
              <span className={`braga-live-led ${coreState}`} />
              <h1>BRAGA // TACTICAL DESKTOP AI</h1>
            </div>
            <div className="braga-sys-sub">
              <span>{uplinkLabel}</span>
              <span className="braga-sep">//</span>
              <span>
                {config.alwaysListeningMode
                  ? 'LISTEN: ALWAYS ON'
                  : config.wakeWordEnabled
                    ? 'WAKE: "BRAGA"'
                    : `HOTKEY: ${(config.globalShortcut || 'ALT+SPACE').toUpperCase()}`}
              </span>
              <span className="braga-sep">//</span>
              <span>VAD: {config.handsFreeVad ? 'AUTO' : 'PTT'}</span>
              {typeof latestLatencyMs === 'number' && (
                <>
                  <span className="braga-sep">//</span>
                  <span>RTT: {latestLatencyMs}MS</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="braga-telemetry-right no-drag">
          <div className="braga-hud-controls">
            {onToggleWakeWord && (
              <button
                id="hub-wake-toggle-btn"
                type="button"
                className={`hud-action-btn ${
                  config.alwaysListeningMode || config.wakeWordEnabled ? 'active' : ''
                }`}
                onClick={onToggleWakeWord}
                title={
                  config.alwaysListeningMode
                    ? 'Always Listening active (no keyword needed) — click to switch to Manual'
                    : config.wakeWordEnabled
                      ? 'Keyword "Braga" mode active — click to switch to Always Listening'
                      : 'Hands-free mic off — click to enable Keyword "Braga" mode'
                }
              >
                <Ear size={12} />
                {config.alwaysListeningMode
                  ? 'LISTEN: ALWAYS'
                  : config.wakeWordEnabled
                    ? 'WAKE: "BRAGA"'
                    : 'MIC: MANUAL'}
              </button>
            )}

            {onOpenHistory && (
              <button
                id="hub-history-btn"
                type="button"
                className={`hud-action-btn ${historyCount > 0 ? 'active' : ''}`}
                onClick={onOpenHistory}
                title="Open Braga transcription & conversation history"
              >
                <Brain size={12} />
                {historyCount > 0 ? `LOG [${historyCount}]` : 'LOG'}
              </button>
            )}

            {windowCount > 0 && (
              <>
                <button
                  id="hub-tile-windows-btn"
                  type="button"
                  className="hud-action-btn"
                  onClick={() => onArrangeWindows('tile')}
                  title="Tile all open insight windows"
                >
                  <LayoutGrid size={12} />
                  TILE [{windowCount}]
                </button>
                <button
                  id="hub-cascade-windows-btn"
                  type="button"
                  className="hud-action-btn"
                  onClick={() => onArrangeWindows('cascade')}
                  title="Cascade floating windows"
                >
                  <Layers size={12} />
                  CASCADE
                </button>
                <button
                  id="hub-clear-windows-btn"
                  type="button"
                  className="hud-action-btn danger"
                  onClick={() => onArrangeWindows('closeAll')}
                  title="Purge all insight windows"
                >
                  <Trash2 size={12} />
                  PURGE
                </button>
              </>
            )}

            <button
              id="hub-mute-toggle-btn"
              type="button"
              className={`hud-icon-btn ${config.voiceOutputEnabled ? 'active' : ''}`}
              onClick={onToggleMute}
              title={
                config.voiceOutputEnabled
                  ? 'Braga voice output enabled (click to mute)'
                  : 'Braga voice output muted (click to unmute)'
              }
            >
              {config.voiceOutputEnabled ? (
                <Volume2 size={14} />
              ) : (
                <VolumeX size={14} />
              )}
            </button>

            <button
              id="hub-settings-btn"
              type="button"
              className="hud-icon-btn"
              onClick={onOpenSettings}
              title="Configure Braga Cloud AI & Voice parameters"
            >
              <Settings size={14} />
            </button>

            {isElectron && onHubControl && (
              <>
                <button
                  type="button"
                  className="hud-icon-btn"
                  onClick={() => onHubControl('minimize')}
                  title="Minimise Braga Desktop Display"
                >
                  <Minus size={14} />
                </button>
                <button
                  type="button"
                  className="hud-icon-btn danger"
                  onClick={() => onHubControl('close')}
                  title="Hide Braga to System Tray"
                >
                  <X size={14} />
                </button>
              </>
            )}
          </div>

          <div className="braga-chrono-block">
            <div className="braga-clock">{timeString}</div>
            <div className="braga-date">{dateString}</div>
          </div>
        </div>
      </header>

      {/* Side Optical Horizon Calipers with Live PC Telemetry */}
      <div className="braga-side-rail left" aria-hidden="true">
        <span>{telemetry ? `CPU.${String(telemetry.cpuUsagePercent).padStart(2, '0')}%` : 'SYS.01'}</span>
        <div className="rail-line" />
        <span>{telemetry ? `RAM.${String(telemetry.memUsagePercent).padStart(2, '0')}%` : 'AUDIO.RX'}</span>
      </div>
      <div className="braga-side-rail right" aria-hidden="true">
        <span>{config.webSearchEnabled ? 'WEB.LIVE' : 'HUD.MK4'}</span>
        <div className="rail-line" />
        <span>WIN.{String(windowCount).padStart(2, '0')}</span>
      </div>

      {/* Central JARVIS-Inspired Crimson & Black BRAGA Reactor Core */}
      <div
        className={`braga-core-stage ${coreState} ${
          hasVisibleWindows ? 'recessed' : ''
        }`}
      >
        <svg
          className="braga-core-svg"
          viewBox="0 0 540 540"
          role="img"
          aria-label="Braga Tactical Core Display"
        >
          <defs>
            <radialGradient id="bragaCoreGlow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="rgba(235, 24, 44, 0.28)" />
              <stop offset="52%" stopColor="rgba(160, 12, 26, 0.09)" />
              <stop offset="100%" stopColor="rgba(5, 5, 7, 0)" />
            </radialGradient>
            <radialGradient id="bragaNucleusFill" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#1b0509" />
              <stop offset="78%" stopColor="#090305" />
              <stop offset="100%" stopColor="#1f070b" />
            </radialGradient>
          </defs>

          {/* Ambient Radial Core Field */}
          <circle cx="270" cy="270" r="255" fill="url(#bragaCoreGlow)" />

          {/* Static Precision Crosshair Reticles */}
          <line
            x1="14"
            y1="270"
            x2="58"
            y2="270"
            stroke="rgba(225, 29, 47, 0.32)"
            strokeWidth="1"
          />
          <line
            x1="482"
            y1="270"
            x2="526"
            y2="270"
            stroke="rgba(225, 29, 47, 0.32)"
            strokeWidth="1"
          />
          <line
            x1="270"
            y1="14"
            x2="270"
            y2="58"
            stroke="rgba(225, 29, 47, 0.32)"
            strokeWidth="1"
          />
          <line
            x1="270"
            y1="482"
            x2="270"
            y2="526"
            stroke="rgba(225, 29, 47, 0.32)"
            strokeWidth="1"
          />

          {/* Ring 1: Outer 360-Degree Azimuth Scale (Slow Clockwise Rotation) */}
          <g className="braga-ring-azimuth">
            <circle
              cx="270"
              cy="270"
              r="233"
              fill="none"
              stroke="rgba(225, 29, 47, 0.18)"
              strokeWidth="1"
            />
            {azimuthTicks.map((t) => (
              <g key={t.deg}>
                <line
                  x1={t.x1}
                  y1={t.y1}
                  x2={t.x2}
                  y2={t.y2}
                  stroke={
                    t.isMajor
                      ? 'rgba(255, 48, 68, 0.72)'
                      : 'rgba(225, 29, 47, 0.28)'
                  }
                  strokeWidth={t.isMajor ? 1.6 : 0.9}
                />
                {t.deg % 90 === 0 && (
                  <text
                    x={t.lx}
                    y={t.ly + 3}
                    textAnchor="middle"
                    fontSize="8.5"
                    fill="rgba(255, 92, 106, 0.65)"
                    fontFamily="var(--font-mono)"
                  >
                    {String(t.deg).padStart(3, '0')}
                  </text>
                )}
              </g>
            ))}
          </g>

          {/* Ring 2: Counter-Rotating Tactical Segmented Telemetry Arc */}
          <g className="braga-ring-outer-arc">
            <circle
              cx="270"
              cy="270"
              r="192"
              fill="none"
              stroke="rgba(235, 28, 46, 0.55)"
              strokeWidth="2.2"
              strokeDasharray="96 28 22 16 142 36 44 22"
            />
            <circle
              cx="270"
              cy="270"
              r="184"
              fill="none"
              stroke="rgba(255, 64, 80, 0.22)"
              strokeWidth="1"
              strokeDasharray="6 8"
            />
          </g>

          {/* Ring 3: Live Audio-Reactive Radial Frequency Corona */}
          <g className="braga-radial-spectrum">
            {waveformBars.map((val, idx) => {
              const count = waveformBars.length || 28;
              const angle = (idx / count) * Math.PI * 2 - Math.PI / 2;
              const activeAmp =
                coreState === 'listening'
                  ? val * 42
                  : coreState === 'speaking'
                    ? 8 + ((idx * 11) % 24)
                    : coreState === 'synthesizing'
                      ? 10 + ((idx * 5) % 14)
                      : 4;
              const rStart = 140;
              const rEnd = rStart + Math.max(4, activeAmp);
              const x1 = 270 + Math.cos(angle) * rStart;
              const y1 = 270 + Math.sin(angle) * rStart;
              const x2 = 270 + Math.cos(angle) * rEnd;
              const y2 = 270 + Math.sin(angle) * rEnd;

              return (
                <line
                  key={idx}
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke={
                    coreState === 'listening' || coreState === 'speaking'
                      ? '#ff2e43'
                      : 'rgba(225, 29, 47, 0.48)'
                  }
                  strokeWidth="2.6"
                  strokeLinecap="round"
                />
              );
            })}
          </g>

          {/* Ring 4: Fast Inner Gimbal Calipers */}
          <g className="braga-ring-inner-gimbal">
            <circle
              cx="270"
              cy="270"
              r="128"
              fill="none"
              stroke="rgba(255, 46, 67, 0.72)"
              strokeWidth="2.5"
              strokeDasharray="64 42 24 42"
            />
            <circle
              cx="270"
              cy="270"
              r="116"
              fill="none"
              stroke="rgba(225, 29, 47, 0.32)"
              strokeWidth="1.2"
              strokeDasharray="18 10"
            />
          </g>

          {/* Central Clickable BRAGA Reactor Core */}
          <g
            className="braga-core-trigger"
            onClick={onToggleVoice}
            role="button"
            tabIndex={0}
            aria-label="Activate Braga Voice Command"
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onToggleVoice();
              }
            }}
          >
            <circle
              cx="270"
              cy="270"
              r="96"
              fill="url(#bragaNucleusFill)"
              stroke={
                coreState === 'listening'
                  ? '#ff3347'
                  : 'rgba(225, 29, 47, 0.65)'
              }
              strokeWidth={coreState === 'listening' ? 2.4 : 1.5}
            />
            <circle
              cx="270"
              cy="270"
              r="86"
              fill="none"
              stroke="rgba(255, 70, 86, 0.25)"
              strokeWidth="1"
              strokeDasharray="3 5"
            />

            <text
              x="270"
              y="265"
              textAnchor="middle"
              fill="#f7f3f4"
              fontSize="24"
              fontWeight="700"
              letterSpacing="7"
            >
              BRAGA
            </text>
            <text
              x="270"
              y="287"
              textAnchor="middle"
              fill="#ff3b4e"
              fontSize="9"
              fontFamily="var(--font-mono)"
              letterSpacing="2.2"
            >
              {stateReadout}
            </text>
            <text
              x="270"
              y="305"
              textAnchor="middle"
              fill="rgba(240, 225, 228, 0.45)"
              fontSize="8"
              fontFamily="var(--font-mono)"
              letterSpacing="1.4"
            >
              {coreState === 'listening'
                ? '[ CLICK TO DISPATCH ]'
                : config.alwaysListeningMode
                  ? '[ ALWAYS LISTENING — SPEAK ANYTIME ]'
                  : config.wakeWordEnabled
                    ? '[ SAY "BRAGA" OR CLICK CORE ]'
                    : '[ CLICK CORE TO SPEAK ]'}
            </text>
          </g>
        </svg>
      </div>
    </div>
  );
}
