import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import type { CodePayload } from '../../types/assistant';

interface CodeWindowViewProps {
  payload: CodePayload;
}

export function CodeWindowView({ payload }: CodeWindowViewProps) {
  const [copied, setCopied] = useState(false);
  const lines = (payload.code || '').split('\n');

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(payload.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore
    }
  };

  return (
    <div>
      {payload.explanation && (
        <p className="code-explanation">{payload.explanation}</p>
      )}

      <div className="code-block-shell">
        <div className="code-block-header">
          <span>
            {payload.filename || `snippet.${payload.language || 'ts'}`}{' '}
            <span style={{ opacity: 0.55 }}>· {payload.language}</span>
          </span>
          <button type="button" className="toolbar-btn" onClick={handleCopy}>
            {copied ? <Check size={12} /> : <Copy size={12} />}
            {copied ? 'Copied' : 'Copy Code'}
          </button>
        </div>

        <pre className="code-pre">
          <code>
            {lines.map((line, idx) => (
              <div key={idx} className="code-line">
                <span className="code-line-num">{idx + 1}</span>
                <span>{line || ' '}</span>
              </div>
            ))}
          </code>
        </pre>
      </div>

      {payload.highlights && payload.highlights.length > 0 && (
        <div className="code-highlights">
          {payload.highlights.map((hl, idx) => (
            <div key={idx} className="code-highlight-item">
              <span className="code-highlight-key">{hl.line}:</span>
              <span style={{ color: 'var(--text-secondary)' }}>{hl.note}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
