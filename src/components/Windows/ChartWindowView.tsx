import { BarChart3, Download, LineChart, Table } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { ChartPayload } from '../../types/assistant';

const SERIES_COLORS = [
  '#ff2e43',
  '#d8dce3',
  '#ff784d',
  '#9e1122',
];

interface ChartWindowViewProps {
  title: string;
  payload: ChartPayload;
}

export function ChartWindowView({ title, payload }: ChartWindowViewProps) {
  const [viewMode, setViewMode] = useState<'bar' | 'line' | 'table'>(
    payload.chartType === 'line' ? 'line' : 'bar'
  );
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const series = useMemo(
    () =>
      payload.series.length > 0
        ? payload.series.map((s, idx) => ({
            ...s,
            color: s.color || SERIES_COLORS[idx % SERIES_COLORS.length],
          }))
        : [{ key: 'value', name: 'Value', color: SERIES_COLORS[0] }],
    [payload.series]
  );

  const maxValue = useMemo(() => {
    let max = 1;
    for (const row of payload.data) {
      for (const s of series) {
        const num = Number(row[s.key] ?? 0);
        if (!Number.isNaN(num) && num > max) max = num;
      }
    }
    return Math.ceil(max * 1.12);
  }, [payload.data, series]);

  const exportCsv = () => {
    const headers = ['Category', ...series.map((s) => s.name)];
    const rows = payload.data.map((d) => [
      `"${String(d.label).replace(/"/g, '""')}"`,
      ...series.map((s) => String(d[s.key] ?? '')),
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // SVG dimensions
  const svgW = 480;
  const svgH = 205;
  const padL = 38;
  const padR = 14;
  const padT = 14;
  const padB = 34;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;
  const count = Math.max(1, payload.data.length);

  return (
    <div>
      <div className="chart-header-row">
        <p className="chart-subtitle">{payload.subtitle || 'Quantitative Insight View'}</p>
        <div style={{ display: 'flex', gap: 5 }}>
          <button
            type="button"
            className={`toolbar-btn ${viewMode === 'bar' ? 'active' : ''}`}
            onClick={() => setViewMode('bar')}
            title="Bar chart"
          >
            <BarChart3 size={13} />
            Bar
          </button>
          <button
            type="button"
            className={`toolbar-btn ${viewMode === 'line' ? 'active' : ''}`}
            onClick={() => setViewMode('line')}
            title="Line chart"
          >
            <LineChart size={13} />
            Line
          </button>
          <button
            type="button"
            className={`toolbar-btn ${viewMode === 'table' ? 'active' : ''}`}
            onClick={() => setViewMode('table')}
            title="Table view"
          >
            <Table size={13} />
            Table
          </button>
          <button
            type="button"
            className="toolbar-btn"
            onClick={exportCsv}
            title="Export CSV"
          >
            <Download size={13} />
          </button>
        </div>
      </div>

      {payload.kpis && payload.kpis.length > 0 && (
        <div className="kpi-strip">
          {payload.kpis.map((kpi, idx) => (
            <div key={idx} className="kpi-block">
              <div className="kpi-label">{kpi.label}</div>
              <div className="kpi-value">{kpi.value}</div>
              {kpi.delta && (
                <div className={`kpi-delta ${kpi.trend || ''}`}>{kpi.delta}</div>
              )}
            </div>
          ))}
        </div>
      )}

      {viewMode === 'table' ? (
        <div className="data-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Category</th>
                {series.map((s) => (
                  <th key={s.key}>{s.name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {payload.data.map((row, idx) => (
                <tr key={idx}>
                  <td>{row.label}</td>
                  {series.map((s) => (
                    <td key={s.key} style={{ fontFamily: 'var(--font-mono)' }}>
                      {row[s.key] ?? '—'}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="chart-canvas-box">
          <div className="chart-legend">
            {series.map((s) => (
              <span key={s.key} className="legend-item">
                <span className="legend-swatch" style={{ background: s.color }} />
                {s.name}
              </span>
            ))}
            {hoverIdx !== null && payload.data[hoverIdx] && (
              <span
                style={{
                  marginLeft: 'auto',
                  fontFamily: 'var(--font-mono)',
                  fontSize: 11,
                  color: 'var(--text-primary)',
                }}
              >
                {payload.data[hoverIdx].label}:{' '}
                {series
                  .map((s) => `${payload.data[hoverIdx][s.key] ?? 0}`)
                  .join(' / ')}
              </span>
            )}
          </div>

          <svg
            viewBox={`0 0 ${svgW} ${svgH}`}
            style={{ width: '100%', height: 'auto', display: 'block' }}
            role="img"
            aria-label={title}
          >
            {/* Horizontal Y-axis reference ticks */}
            {[0, 0.25, 0.5, 0.75, 1].map((t) => {
              const y = padT + plotH - t * plotH;
              const val = Math.round(t * maxValue);
              return (
                <g key={t}>
                  <line
                    x1={padL}
                    x2={svgW - padR}
                    y1={y}
                    y2={y}
                    stroke="hsla(220, 16%, 86%, 0.08)"
                    strokeDasharray={t === 0 ? undefined : '3 3'}
                  />
                  <text
                    x={padL - 6}
                    y={y + 3}
                    textAnchor="end"
                    fontSize="9.5"
                    fill="hsl(215, 11%, 52%)"
                    fontFamily="var(--font-mono)"
                  >
                    {val}
                  </text>
                </g>
              );
            })}

            {viewMode === 'bar' &&
              payload.data.map((d, rowIdx) => {
                const groupW = plotW / count;
                const groupX = padL + rowIdx * groupW;
                const innerPad = Math.max(8, groupW * 0.18);
                const availW = Math.max(10, groupW - innerPad * 2);
                const barW = Math.max(6, availW / series.length - 3);
                const isHovered = hoverIdx === rowIdx;

                return (
                  <g
                    key={d.label}
                    onMouseEnter={() => setHoverIdx(rowIdx)}
                    onMouseLeave={() => setHoverIdx(null)}
                    style={{ cursor: 'pointer' }}
                  >
                    {isHovered && (
                      <rect
                        x={groupX + 2}
                        y={padT}
                        width={groupW - 4}
                        height={plotH}
                        rx={4}
                        fill="hsla(210, 20%, 95%, 0.04)"
                      />
                    )}
                    {series.map((s, sIdx) => {
                      const raw = Number(d[s.key] ?? 0);
                      const h = Math.max(2, (raw / maxValue) * plotH);
                      const bx = groupX + innerPad + sIdx * (barW + 3);
                      const by = padT + plotH - h;
                      return (
                        <rect
                          key={s.key}
                          x={bx}
                          y={by}
                          width={barW}
                          height={h}
                          rx={3}
                          fill={s.color}
                          opacity={hoverIdx === null || isHovered ? 0.92 : 0.55}
                        />
                      );
                    })}
                    <text
                      x={groupX + groupW / 2}
                      y={svgH - 11}
                      textAnchor="middle"
                      fontSize="10"
                      fill="hsl(215, 13%, 72%)"
                    >
                      {String(d.label).slice(0, 13)}
                    </text>
                  </g>
                );
              })}

            {viewMode === 'line' &&
              series.map((s) => {
                const pts = payload.data.map((d, idx) => {
                  const x =
                    count === 1
                      ? padL + plotW / 2
                      : padL + (idx / (count - 1)) * plotW;
                  const val = Number(d[s.key] ?? 0);
                  const y = padT + plotH - (val / maxValue) * plotH;
                  return { x, y, label: d.label, val, idx };
                });
                const polyline = pts.map((p) => `${p.x},${p.y}`).join(' ');
                return (
                  <g key={s.key}>
                    <polyline
                      fill="none"
                      stroke={s.color}
                      strokeWidth={2.2}
                      points={polyline}
                    />
                    {pts.map((p) => (
                      <circle
                        key={p.idx}
                        cx={p.x}
                        cy={p.y}
                        r={hoverIdx === p.idx ? 5 : 3.5}
                        fill={s.color}
                        onMouseEnter={() => setHoverIdx(p.idx)}
                        onMouseLeave={() => setHoverIdx(null)}
                        style={{ cursor: 'pointer' }}
                      />
                    ))}
                  </g>
                );
              })}

            {viewMode === 'line' &&
              payload.data.map((d, idx) => {
                const x =
                  count === 1
                    ? padL + plotW / 2
                    : padL + (idx / (count - 1)) * plotW;
                return (
                  <text
                    key={d.label}
                    x={x}
                    y={svgH - 11}
                    textAnchor="middle"
                    fontSize="10"
                    fill="hsl(215, 13%, 72%)"
                  >
                    {String(d.label).slice(0, 12)}
                  </text>
                );
              })}
          </svg>
        </div>
      )}

      {payload.takeaway && (
        <div className="chart-takeaway">{payload.takeaway}</div>
      )}
    </div>
  );
}
