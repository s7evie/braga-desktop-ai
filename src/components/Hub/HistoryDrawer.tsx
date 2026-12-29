import {
  Check,
  Copy,
  FolderOpen,
  History,
  Play,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { TranscriptLogEntry } from '../../types/assistant';

interface HistoryDrawerProps {
  entries: TranscriptLogEntry[];
  historyFilePath?: string | null;
  isElectron: boolean;
  onRerun: (transcript: string) => void;
  onClear: () => Promise<void>;
  onRevealFile?: () => Promise<void>;
  onClose: () => void;
}

function formatEntryTime(ts: number): string {
  const d = new Date(ts);
  const time = d.toLocaleTimeString('en-GB', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const date = d.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
  });
  return `${time} · ${date.toUpperCase()}`;
}

export function HistoryDrawer({
  entries,
  historyFilePath,
  isElectron,
  onRerun,
  onClear,
  onRevealFile,
  onClose,
}: HistoryDrawerProps) {
  const [search, setSearch] = useState('');
  const [showWakeIgnored, setShowWakeIgnored] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);

  const ignoredCount = useMemo(
    () => entries.filter((e) => e.kind === 'wake_ignored').length,
    [entries]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...entries]
      .reverse()
      .filter((entry) => {
        if (!showWakeIgnored && entry.kind === 'wake_ignored') return false;
        if (!q) return true;
        return (
          entry.transcript.toLowerCase().includes(q) ||
          (entry.spokenReply || '').toLowerCase().includes(q) ||
          (entry.actionsSummary || []).some((a) => a.toLowerCase().includes(q))
        );
      });
  }, [entries, search, showWakeIgnored]);

  const handleCopy = async (entry: TranscriptLogEntry) => {
    try {
      await navigator.clipboard?.writeText(entry.transcript);
      setCopiedId(entry.id);
      window.setTimeout(() => {
        setCopiedId((curr) => (curr === entry.id ? null : curr));
      }, 1600);
    } catch {
      // Ignore clipboard failures in restricted contexts
    }
  };

  return (
    <div
      className="history-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Braga Transcription History"
    >
      <aside
        className="history-drawer"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="history-drawer-header">
          <div className="history-drawer-title">
            <History size={15} />
            <h2>TRANSCRIPTION &amp; DIRECTIVE LOG</h2>
            <span className="history-count-pill">{filtered.length}</span>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close transcription history"
          >
            <X size={15} />
          </button>
        </div>

        <div className="history-drawer-toolbar">
          <div className="history-search-wrap">
            <Search size={13} />
            <input
              type="text"
              className="history-search-input"
              aria-label="Filter transcripts"
              placeholder="Filter transcripts, replies, or actions…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div className="history-toolbar-actions">
            <label className="history-filter-toggle">
              <input
                type="checkbox"
                checked={showWakeIgnored}
                onChange={(e) => setShowWakeIgnored(e.target.checked)}
              />
              <span>
                Raw wake captures{ignoredCount > 0 ? ` (${ignoredCount})` : ''}
              </span>
            </label>

            <div style={{ display: 'flex', gap: 6 }}>
              {isElectron && onRevealFile && (
                <button
                  type="button"
                  className="toolbar-btn"
                  onClick={() => void onRevealFile()}
                  title={
                    historyFilePath
                      ? `Open folder containing ${historyFilePath}`
                      : 'Reveal transcript log file'
                  }
                >
                  <FolderOpen size={12} />
                  Log File
                </button>
              )}
              <button
                type="button"
                className="toolbar-btn danger"
                disabled={clearing || entries.length === 0}
                onClick={async () => {
                  setClearing(true);
                  try {
                    await onClear();
                  } finally {
                    setClearing(false);
                  }
                }}
              >
                <Trash2 size={12} />
                {clearing ? 'Clearing…' : 'Clear'}
              </button>
            </div>
          </div>

          {isElectron && historyFilePath && (
            <div className="history-file-path" title={historyFilePath}>
              SAVED: {historyFilePath}
            </div>
          )}
        </div>

        <div className="history-drawer-list">
          {filtered.length === 0 ? (
            <div className="history-empty">
              {entries.length === 0
                ? 'No transcriptions logged yet, Stevie. Speak or type a directive and it will appear here automatically.'
                : 'No entries match your current filter.'}
            </div>
          ) : (
            filtered.map((entry) => {
              const isIgnored = entry.kind === 'wake_ignored';
              return (
                <article
                  key={entry.id}
                  className={`history-entry-card ${isIgnored ? 'ignored' : ''}`}
                >
                  <div className="history-entry-meta">
                    <span className="history-entry-time">
                      {formatEntryTime(entry.timestamp)}
                    </span>
                    <div className="history-entry-badges">
                      {isIgnored ? (
                        <span className="history-badge muted">
                          WAKE IGNORED
                        </span>
                      ) : (
                        <>
                          {entry.providerUsed && (
                            <span className="history-badge">
                              {entry.providerUsed.toUpperCase()}
                            </span>
                          )}
                          {typeof entry.latencyMs === 'number' && (
                            <span className="history-badge muted">
                              {entry.latencyMs}MS
                            </span>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  <div className="history-entry-transcript">
                    <span className="history-role-tag">YOU SAID</span>
                    <span>“{entry.transcript}”</span>
                  </div>

                  {entry.spokenReply && (
                    <div className="history-entry-reply">
                      <span className="history-role-tag reply">BRAGA</span>
                      <span>{entry.spokenReply}</span>
                    </div>
                  )}

                  {entry.actionsSummary && entry.actionsSummary.length > 0 && (
                    <div className="history-action-chips">
                      {entry.actionsSummary.map((act, idx) => (
                        <span key={`${entry.id}-act-${idx}`} className="history-action-chip">
                          {act}
                        </span>
                      ))}
                    </div>
                  )}

                  {entry.error && (
                    <div className="history-entry-error">{entry.error}</div>
                  )}

                  <div className="history-entry-controls">
                    <button
                      type="button"
                      className="toolbar-btn"
                      onClick={() => void handleCopy(entry)}
                    >
                      {copiedId === entry.id ? (
                        <>
                          <Check size={11} /> Copied
                        </>
                      ) : (
                        <>
                          <Copy size={11} /> Copy
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      className="toolbar-btn"
                      onClick={() => {
                        onRerun(entry.transcript);
                        onClose();
                      }}
                    >
                      <Play size={11} /> Re-run
                    </button>
                  </div>
                </article>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
}
