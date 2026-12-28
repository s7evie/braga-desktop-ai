import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { NotesPayload } from '../../types/assistant';

interface NotesWindowViewProps {
  payload: NotesPayload;
  onSave: (next: NotesPayload) => void;
}

export function NotesWindowView({ payload, onSave }: NotesWindowViewProps) {
  const [newItemText, setNewItemText] = useState('');
  const sourceBody = payload.markdownBody || '';
  const [draftOverride, setDraftOverride] = useState<{
    source: string;
    value: string;
  } | null>(null);

  const bodyDraft =
    draftOverride?.source === sourceBody ? draftOverride.value : sourceBody;

  const toggleItem = (id: string) => {
    const items = payload.items.map((it) =>
      it.id === id ? { ...it, checked: !it.checked } : it
    );
    onSave({ ...payload, items });
  };

  const deleteItem = (id: string) => {
    const items = payload.items.filter((it) => it.id !== id);
    onSave({ ...payload, items });
  };

  const addItem = () => {
    const trimmed = newItemText.trim();
    if (!trimmed) return;
    const nextItem = {
      id: `item-${Date.now()}`,
      text: trimmed,
      checked: false,
      isTask: true,
    };
    setNewItemText('');
    onSave({
      ...payload,
      items: [...payload.items, nextItem],
    });
  };

  const commitBody = () => {
    if (bodyDraft !== payload.markdownBody) {
      onSave({ ...payload, markdownBody: bodyDraft });
    }
  };

  return (
    <div>
      {payload.summary && (
        <p className="chart-subtitle" style={{ marginBottom: 10 }}>
          {payload.summary}
        </p>
      )}

      <div className="note-add-row">
        <input
          type="text"
          className="note-add-input"
          placeholder="Add checklist item or dictate by voice…"
          value={newItemText}
          onChange={(e) => setNewItemText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') addItem();
          }}
        />
        <button type="button" className="toolbar-btn" onClick={addItem}>
          <Plus size={13} />
          Add
        </button>
      </div>

      {payload.items.length > 0 && (
        <div className="notes-checklist">
          {payload.items.map((item) => (
            <div key={item.id} className="note-task-row">
              <input
                type="checkbox"
                checked={Boolean(item.checked)}
                onChange={() => toggleItem(item.id)}
              />
              <span
                className={`note-task-text ${item.checked ? 'checked' : ''}`}
              >
                {item.text}
              </span>
              <button
                type="button"
                className="icon-btn danger"
                onClick={() => deleteItem(item.id)}
                title="Remove item"
                style={{ width: 22, height: 22 }}
              >
                <Trash2 size={12} />
              </button>
            </div>
          ))}
        </div>
      )}

      <label
        className="field-label"
        style={{ display: 'block', marginBottom: 6 }}
      >
        Scratchpad Notes
      </label>
      <textarea
        className="notes-textarea"
        value={bodyDraft}
        onChange={(e) =>
          setDraftOverride({ source: sourceBody, value: e.target.value })
        }
        onBlur={commitBody}
        placeholder="Jot notes here or ask VoxDesk to append insights…"
      />
    </div>
  );
}
