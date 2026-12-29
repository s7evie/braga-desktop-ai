import { Maximize2, MessageSquarePlus, Minus, Pin, Send, X } from 'lucide-react';
import { useRef, useState } from 'react';
import type {
  InsightPayload,
  InsightWindowRecord,
  SingleWindowAction,
} from '../../types/assistant';
import { ChartWindowView } from './ChartWindowView';
import { CodeWindowView } from './CodeWindowView';
import { NotesWindowView } from './NotesWindowView';
import { ResearchWindowView } from './ResearchWindowView';
import { TelemetryWindowView } from './TelemetryWindowView';
import { TimerWindowView } from './TimerWindowView';
import { WebcamWindowView } from './WebcamWindowView';
import { WebWindowView } from './WebWindowView';

interface InsightWindowShellProps {
  record: InsightWindowRecord;
  standalone?: boolean;
  zIndex?: number;
  onAction: (action: SingleWindowAction, id: string) => void;
  onUpdatePayload: (id: string, payload: InsightPayload) => void;
  onAskFollowUp?: (prompt: string, windowId: string) => void;
  onAskWithImage?: (prompt: string, imageBase64: string, windowId: string) => void;
  onTimerCompleted?: (label: string) => void;
}

export function InsightWindowShell({
  record,
  standalone = false,
  zIndex = 10,
  onAction,
  onUpdatePayload,
  onAskFollowUp,
  onAskWithImage,
  onTimerCompleted,
}: InsightWindowShellProps) {
  const [followUpOpen, setFollowUpOpen] = useState(false);
  const [followUpText, setFollowUpText] = useState('');
  const lastBoundsKey = `${record.bounds?.x}-${record.bounds?.y}-${record.bounds?.width}`;
  const [dragState, setDragState] = useState<{
    boundsKey: string;
    x: number;
    y: number;
  } | null>(null);
  const dragStartRef = useRef<{
    pointerX: number;
    pointerY: number;
    originX: number;
    originY: number;
  } | null>(null);

  const activeDrag =
    dragState?.boundsKey === lastBoundsKey ? dragState : null;
  const baseX = activeDrag?.x ?? record.bounds?.x ?? 32;
  const baseY = activeDrag?.y ?? record.bounds?.y ?? 24;
  const width = record.bounds?.width ?? 520;
  const height = record.bounds?.height ?? 440;

  const handlePointerDownTitlebar = (e: React.PointerEvent<HTMLDivElement>) => {
    if (standalone) return;
    if ((e.target as HTMLElement).closest('button, input')) return;
    onAction('focus', record.id);
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartRef.current = {
      pointerX: e.clientX,
      pointerY: e.clientY,
      originX: baseX,
      originY: baseY,
    };
  };

  const handlePointerMoveTitlebar = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current || standalone) return;
    const dx = e.clientX - dragStartRef.current.pointerX;
    const dy = e.clientY - dragStartRef.current.pointerY;
    setDragState({
      boundsKey: lastBoundsKey,
      x: Math.max(8, dragStartRef.current.originX + dx),
      y: Math.max(8, dragStartRef.current.originY + dy),
    });
  };

  const handlePointerUpTitlebar = () => {
    dragStartRef.current = null;
  };

  const submitFollowUp = () => {
    const trimmed = followUpText.trim();
    if (!trimmed || !onAskFollowUp) return;
    onAskFollowUp(trimmed, record.id);
    setFollowUpText('');
    setFollowUpOpen(false);
  };

  const badgeLabel =
    record.type === 'research' ? 'brief' : record.type;

  return (
    <article
      id={`insight-window-${record.id}`}
      className={`floating-window ${standalone ? 'standalone' : ''}`}
      style={
        standalone
          ? undefined
          : {
              left: baseX,
              top: baseY,
              width,
              height,
              zIndex,
            }
      }
      onMouseDown={() => {
        if (!standalone) onAction('focus', record.id);
      }}
    >
      <header
        className={`window-titlebar ${standalone ? 'drag-region' : ''}`}
        onPointerDown={handlePointerDownTitlebar}
        onPointerMove={handlePointerMoveTitlebar}
        onPointerUp={handlePointerUpTitlebar}
      >
        <div className="window-title-group">
          <span className={`window-type-badge ${record.type}`}>
            {badgeLabel}
          </span>
          <span className="window-title-text" title={record.title}>
            {record.title}
          </span>
        </div>

        <div className="window-controls no-drag">
          {onAskFollowUp && (
            <button
              type="button"
              className={`icon-btn ${followUpOpen ? 'active' : ''}`}
              onClick={() => setFollowUpOpen((v) => !v)}
              title="Ask follow-up about this window"
            >
              <MessageSquarePlus size={14} />
            </button>
          )}
          <button
            type="button"
            className={`icon-btn ${record.pinned ? 'active' : ''}`}
            onClick={() => onAction('togglePin', record.id)}
            title={
              record.pinned
                ? 'Pinned Always-on-Top (click to unpin)'
                : 'Pin Always-on-Top'
            }
          >
            <Pin size={13} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => onAction('toggleMaximize', record.id)}
            title="Maximise or restore window"
          >
            <Maximize2 size={12} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => onAction('minimize', record.id)}
            title="Minimise window"
          >
            <Minus size={14} />
          </button>
          <button
            type="button"
            className="icon-btn danger"
            onClick={() => onAction('close', record.id)}
            title="Close window"
          >
            <X size={14} />
          </button>
        </div>
      </header>

      {followUpOpen && onAskFollowUp && (
        <div className="window-followup-bar">
          <input
            type="text"
            className="window-followup-input"
            placeholder={`Follow up on "${record.title}"…`}
            value={followUpText}
            onChange={(e) => setFollowUpText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submitFollowUp();
            }}
            autoFocus
          />
          <button
            type="button"
            className="toolbar-btn"
            onClick={submitFollowUp}
          >
            <Send size={12} />
            Ask
          </button>
        </div>
      )}

      <div className="window-body">
        {record.payload.kind === 'chart' && (
          <ChartWindowView title={record.title} payload={record.payload} />
        )}
        {record.payload.kind === 'research' && (
          <ResearchWindowView title={record.title} payload={record.payload} />
        )}
        {record.payload.kind === 'code' && (
          <CodeWindowView payload={record.payload} />
        )}
        {record.payload.kind === 'notes' && (
          <NotesWindowView
            payload={record.payload}
            onSave={(next) => onUpdatePayload(record.id, next)}
          />
        )}
        {record.payload.kind === 'webcam' && (
          <WebcamWindowView
            payload={record.payload}
            onAnalyseFrame={
              onAskWithImage
                ? (imageBase64, prompt) =>
                    onAskWithImage(prompt, imageBase64, record.id)
                : undefined
            }
          />
        )}
        {record.payload.kind === 'web' && (
          <WebWindowView
            title={record.title}
            payload={record.payload}
            onUpdateUrl={(nextUrl) =>
              onUpdatePayload(record.id, {
                kind: 'web',
                url: nextUrl,
                description:
                  record.payload.kind === 'web'
                    ? record.payload.description
                    : undefined,
                previousUrl:
                  record.payload.kind === 'web' ? record.payload.url : undefined,
              })
            }
            onUpdatePageMeta={({ pageTitle, pageLinks, navLinks, pageTextExcerpt }) => {
              if (record.payload.kind !== 'web') return;
              onUpdatePayload(record.id, {
                ...record.payload,
                pageTitle: pageTitle || record.payload.pageTitle,
                pageLinks,
                navLinks: navLinks ?? record.payload.navLinks,
                pageTextExcerpt: pageTextExcerpt || record.payload.pageTextExcerpt,
              });
            }}
          />
        )}
        {record.payload.kind === 'telemetry' && (
          <TelemetryWindowView payload={record.payload} />
        )}
        {record.payload.kind === 'timer' && (
          <TimerWindowView
            payload={record.payload}
            onSave={(next) => onUpdatePayload(record.id, next)}
            onTimerCompleted={onTimerCompleted}
          />
        )}
      </div>
    </article>
  );
}
