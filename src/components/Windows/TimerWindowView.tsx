import { Pause, Play, Plus, RotateCcw, Timer, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { TimerEntry, TimerPayload } from '../../types/assistant';

interface TimerWindowViewProps {
  payload: TimerPayload;
  onSave: (next: TimerPayload) => void;
  onTimerCompleted?: (label: string) => void;
}

function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  return hrs > 0 ? `${String(hrs).padStart(2, '0')}:${mm}:${ss}` : `${mm}:${ss}`;
}

function playCompletionChime(): void {
  try {
    if (typeof AudioContext === 'undefined') return;
    const ctx = new AudioContext();
    const notes = [587.33, 880, 1174.66];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const start = ctx.currentTime + idx * 0.14;
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.14, start + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.38);
    });
    window.setTimeout(() => void ctx.close().catch(() => {}), 1200);
  } catch {
    // Ignore audio context restriction
  }
}

export function TimerWindowView({
  payload,
  onSave,
  onTimerCompleted,
}: TimerWindowViewProps) {
  const [timers, setTimers] = useState<TimerEntry[]>(payload.timers || []);
  const [syncedSource, setSyncedSource] = useState(payload.timers);
  const [newLabel, setNewLabel] = useState('');
  const [newMinutes, setNewMinutes] = useState('5');
  const completedIdsRef = useRef<Set<string>>(new Set());
  const onCompletedRef = useRef(onTimerCompleted);

  if (syncedSource !== payload.timers) {
    setSyncedSource(payload.timers);
    setTimers(payload.timers || []);
  }

  useEffect(() => {
    onCompletedRef.current = onTimerCompleted;
  }, [onTimerCompleted]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      setTimers((prev) => {
        let changed = false;
        const next = prev.map((t) => {
          if (!t.running) return t;
          changed = true;
          if (t.mode === 'stopwatch') {
            return { ...t, remainingSec: t.remainingSec + 1 };
          }
          const nextRemaining = Math.max(0, t.remainingSec - 1);
          if (nextRemaining === 0 && !completedIdsRef.current.has(t.id)) {
            completedIdsRef.current.add(t.id);
            playCompletionChime();
            onCompletedRef.current?.(t.label);
            return { ...t, remainingSec: 0, running: false, completed: true };
          }
          return { ...t, remainingSec: nextRemaining };
        });
        return changed ? next : prev;
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, []);

  const commitTimers = (next: TimerEntry[]) => {
    setTimers(next);
    onSave({ kind: 'timer', timers: next });
  };

  const toggleRun = (id: string) => {
    commitTimers(
      timers.map((t) =>
        t.id === id
          ? {
              ...t,
              running: !t.running,
              completed: false,
            }
          : t
      )
    );
  };

  const resetTimer = (id: string) => {
    completedIdsRef.current.delete(id);
    commitTimers(
      timers.map((t) =>
        t.id === id
          ? {
              ...t,
              remainingSec: t.mode === 'stopwatch' ? 0 : t.durationSec,
              running: false,
              completed: false,
            }
          : t
      )
    );
  };

  const deleteTimer = (id: string) => {
    completedIdsRef.current.delete(id);
    commitTimers(timers.filter((t) => t.id !== id));
  };

  const addTimer = (minsOverride?: number) => {
    const mins = minsOverride ?? Math.max(0.1, Number(newMinutes) || 5);
    const secs = Math.round(mins * 60);
    const label = newLabel.trim() || `${mins}m Timer`;
    const entry: TimerEntry = {
      id: `timer-${Date.now()}`,
      label,
      durationSec: secs,
      remainingSec: secs,
      running: true,
      mode: 'countdown',
    };
    setNewLabel('');
    commitTimers([...timers, entry]);
  };

  return (
    <div className="timer-shell">
      <div className="timer-add-row">
        <input
          type="text"
          className="note-add-input"
          placeholder="Timer label (e.g. Tea, Stand-up)…"
          value={newLabel}
          onChange={(e) => setNewLabel(e.target.value)}
        />
        <input
          type="number"
          min="1"
          max="240"
          className="note-add-input"
          style={{ width: 68, flex: 'none' }}
          aria-label="Duration in minutes"
          value={newMinutes}
          onChange={(e) => setNewMinutes(e.target.value)}
        />
        <button type="button" className="toolbar-btn" onClick={() => addTimer()}>
          <Plus size={12} />
          Add
        </button>
      </div>

      <div style={{ display: 'flex', gap: 6, marginBottom: 10, flexWrap: 'wrap' }}>
        {[1, 5, 10, 25].map((m) => (
          <button
            key={m}
            type="button"
            className="preset-chip"
            onClick={() => addTimer(m)}
          >
            +{m} min
          </button>
        ))}
      </div>

      <div className="timer-list">
        {timers.map((t) => {
          const pct =
            t.mode === 'stopwatch' || t.durationSec <= 0
              ? 100
              : Math.round((t.remainingSec / t.durationSec) * 100);
          return (
            <div
              key={t.id}
              className={`timer-card ${t.completed ? 'completed' : ''}`}
            >
              <div className="timer-card-top">
                <span className="timer-label">
                  <Timer size={13} style={{ marginRight: 6, verticalAlign: -2 }} />
                  {t.label}
                  {t.completed && (
                    <span className="timer-done-badge">COMPLETE</span>
                  )}
                </span>
                <span className="timer-readout">
                  {formatClock(t.remainingSec)}
                </span>
              </div>

              <div className="meter-track" style={{ margin: '8px 0' }}>
                <div className="meter-fill" style={{ width: `${pct}%` }} />
              </div>

              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className="toolbar-btn"
                  onClick={() => toggleRun(t.id)}
                >
                  {t.running ? <Pause size={12} /> : <Play size={12} />}
                  {t.running ? 'Pause' : 'Start'}
                </button>
                <button
                  type="button"
                  className="toolbar-btn"
                  onClick={() => resetTimer(t.id)}
                  title="Reset timer"
                >
                  <RotateCcw size={12} />
                  Reset
                </button>
                <button
                  type="button"
                  className="icon-btn danger"
                  onClick={() => deleteTimer(t.id)}
                  title="Delete timer"
                  style={{ marginLeft: 'auto', width: 24, height: 24 }}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
