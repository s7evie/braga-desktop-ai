import {
  Brain,
  Check,
  Copy,
  FolderOpen,
  History,
  Play,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { MemoryFact, TranscriptLogEntry } from '../../types/assistant';

interface HistoryDrawerProps {
  entries: TranscriptLogEntry[];
  memories?: MemoryFact[];
  initialTab?: 'history' | 'memory';
  historyFilePath?: string | null;
  isElectron: boolean;
  onRerun: (transcript: string) => void;
  onClear: () => Promise<void>;
  onAddMemory?: (text: string) => Promise<void>;
  onDeleteMemory?: (id: string) => Promise<void>;
  onClearMemories?: () => Promise<void>;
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
  memories = [],
  initialTab = 'history',
  historyFilePath,
  isElectron,
  onRerun,
  onClear,
  onAddMemory,
  onDeleteMemory,
  onClearMemories,
  onRevealFile,
  onClose,
}: HistoryDrawerProps) {
  const [activeTab, setActiveTab] = useState<'history' | 'memory'>(initialTab);
  const [newMemoryText, setNewMemoryText] = useState('');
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

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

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
            {activeTab === 'memory' ? <Brain size={15} /> : <History size={15} />}
            <h2>
              {activeTab === 'memory'
                ? 'LONG-TERM MEMORY'
                : 'TRANSCRIPTION & DIRECTIVE LOG'}
            </h2>
            <span className="history-count-pill">
              {activeTab === 'memory' ? memories.length : filtered.length}
            </span>
          </div>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }} role="tablist" aria-label="History and memory tabs">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'history'}
              className={`toolbar-btn ${activeTab === 'history' ? 'active' : ''}`}
              onClick={() => setActiveTab('history')}
            >
              <History size={12} /> Log
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'memory'}
              className={`toolbar-btn ${activeTab === 'memory' ? 'active' : ''}`}
              onClick={() => setActiveTab('memory')}
            >
              <Brain size={12} /> Memory ({memories.length})
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={onClose}
              aria-label="Close transcription history"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {activeTab === 'memory' ? (
          <>
            <div className="history-drawer-toolbar">
              {onAddMemory && (
                <form
                  style={{ display: 'flex', gap: 6 }}
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const trimmed = newMemoryText.trim();
                    if (!trimmed) return;
                    setNewMemoryText('');
                    await onAddMemory(trimmed);
                  }}
                >
                  <input
                    type="text"
                    className="history-search-input"
                    aria-label="Add long-term memory"
                    placeholder="Add a persistent fact (e.g. I support Hearts, live in Edinburgh)…"
                    value={newMemoryText}
                    onChange={(e) => setNewMemoryText(e.target.value)}
                  />
                  <button
                    type="submit"
                    className="toolbar-btn"
                    disabled={!newMemoryText.trim()}
                  >
                    <Plus size={12} /> Add
                  </button>
                </form>
              )}
              <div className="history-toolbar-actions">
                <span className="field-hint">
                  Persisted across restarts &amp; injected into Braga automatically.
                </span>
                {onClearMemories && (
                  <button
                    type="button"
                    className="toolbar-btn danger"
                    disabled={memories.length === 0}
                    onClick={() => void onClearMemories()}
                  >
                    <Trash2 size={12} /> Clear All
                  </button>
                )}
              </div>
            </div>

            <div className="history-drawer-list">
              {memories.length === 0 ? (
                <div className="history-empty">
                  No long-term memories saved yet. Say “Remember that my favourite team is Hearts” or add a fact above.
                </div>
              ) : (
                [...memories].reverse().map((fact) => (
                  <article key={fact.id} className="history-entry-card">
                    <div className="history-entry-meta">
                      <span className="history-badge">
                        {fact.category.toUpperCase()}
                      </span>
                      <span className="history-entry-time">
                        {formatEntryTime(fact.updatedAt)}
                      </span>
                    </div>
                    <div className="history-entry-transcript">
                      <span>{fact.text}</span>
                    </div>
                    {onDeleteMemory && (
                      <div className="history-entry-controls">
                        <button
                          type="button"
                          className="toolbar-btn danger"
                          onClick={() => void onDeleteMemory(fact.id)}
                        >
                          <Trash2 size={11} /> Forget
                        </button>
                      </div>
                    )}
                  </article>
                ))
              )}
            </div>
          </>
        ) : (
          <>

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
                ? 'No transcriptions logged yet. Speak or type a directive and it will appear here automatically.'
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
          </>
        )}
      </aside>
    </div>
  );
}
