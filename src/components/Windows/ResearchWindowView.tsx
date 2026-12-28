import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import type { ResearchPayload } from '../../types/assistant';

interface ResearchWindowViewProps {
  title: string;
  payload: ResearchPayload;
}

export function ResearchWindowView({ title, payload }: ResearchWindowViewProps) {
  const [copied, setCopied] = useState(false);

  const copyAsMarkdown = async () => {
    const lines: string[] = [
      `# ${title}`,
      '',
      payload.executiveSummary,
      '',
    ];
    for (const sec of payload.sections || []) {
      lines.push(`## ${sec.heading}`);
      if (sec.body) lines.push(sec.body);
      for (const b of sec.bullets || []) {
        lines.push(`- ${b}`);
      }
      lines.push('');
    }
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div>
      <div className="research-meta-row">
        <span className="research-category">
          {payload.category || 'Executive Insight Brief'}
        </span>
        <button type="button" className="toolbar-btn" onClick={copyAsMarkdown}>
          {copied ? <Check size={12} /> : <Copy size={12} />}
          {copied ? 'Copied' : 'Copy Brief'}
        </button>
      </div>

      <div className="research-summary-box">{payload.executiveSummary}</div>

      {payload.metrics && payload.metrics.length > 0 && (
        <div className="kpi-strip">
          {payload.metrics.map((m, idx) => (
            <div key={idx} className="kpi-block">
              <div className="kpi-label">{m.label}</div>
              <div className="kpi-value" style={{ fontSize: 14 }}>
                {m.value}
              </div>
            </div>
          ))}
        </div>
      )}

      {payload.sections?.map((sec, idx) => (
        <section key={idx} className="research-section">
          <h3>{sec.heading}</h3>
          {sec.body && <p>{sec.body}</p>}
          {sec.bullets && sec.bullets.length > 0 && (
            <ul className="research-bullets">
              {sec.bullets.map((b, bIdx) => (
                <li key={bIdx}>{b}</li>
              ))}
            </ul>
          )}
        </section>
      ))}

      {payload.comparisonTable &&
        payload.comparisonTable.headers.length > 0 && (
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  {payload.comparisonTable.headers.map((h, idx) => (
                    <th key={idx}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {payload.comparisonTable.rows.map((row, rIdx) => (
                  <tr key={rIdx}>
                    {row.map((cell, cIdx) => (
                      <td key={cIdx}>{cell}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
    </div>
  );
}
