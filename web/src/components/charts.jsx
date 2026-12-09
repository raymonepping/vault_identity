// components/charts.jsx: the Stats page's charts (prompt 11), drawn by hand in
// SVG and CSS, no chart library. The dataviz method: thin marks (bars <= 24px,
// 4px rounded data end, 2px gap between touching marks), 2px lines with ringed
// end dots, a hairline solid grid, a legend for two or more series, a tooltip
// on hover AND keyboard focus that never gates a value (every chart has a
// table view), text in text tokens, colour from the --viz-* tokens.
import { useEffect, useRef, useState } from 'react';

// The chart's real width in CSS pixels, so the SVG is drawn 1:1 and its text
// keeps its size on a wide card (a scaled viewBox would grow 11px to 20px).
function useWidth(fallback = 640) {
  const ref = useRef(null);
  const [w, setW] = useState(fallback);
  useEffect(() => {
    if (!ref.current || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

export const fmt = (n, digits = 0) =>
  n === null || n === undefined || Number.isNaN(n)
    ? '–'
    : Math.abs(n) >= 10_000
      ? new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n)
      : n.toLocaleString('en', { maximumFractionDigits: digits, minimumFractionDigits: 0 });
export const clock = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

// Clean ticks: 0 and three or four steps of 1, 2 or 5 x 10^k.
function ticks(max) {
  if (!(max > 0)) return { top: 1, list: [0, 1] };
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  const top = Math.ceil(max / step) * step;
  const list = [];
  for (let v = 0; v <= top + step / 2; v += step) list.push(Number(v.toPrecision(6)));
  return { top, list };
}

// A rect with rounded top corners (the data end of a column).
const roundTop = (x, y, w, h, r) => {
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
};

function Tip({ tip }) {
  if (!tip) return null;
  return (
    <div className="viz-tip" style={{ left: `${tip.x}%`, top: tip.y ?? 0 }} role="status">
      <div className="viz-tip__title">{tip.title}</div>
      {tip.rows.map((r) => (
        <div key={r.label} className="viz-tip__row">
          <span className="viz-key viz-key--line" style={{ '--c': r.color }} aria-hidden="true" />
          <strong>{r.value}</strong>
          <span>{r.label}</span>
        </div>
      ))}
    </div>
  );
}

export function Legend({ items, shape = 'rect' }) {
  if (!items || items.length < 2) return null;
  return (
    <ul className="viz-legend" aria-label="Legend">
      {items.map((s) => (
        <li key={s.key || s.label}>
          <span className={`viz-key viz-key--${shape}`} style={{ '--c': s.color }} aria-hidden="true" />
          {s.label}
          {s.value !== undefined && <strong className="viz-legend__value">{s.value}</strong>}
        </li>
      ))}
    </ul>
  );
}

// A chart card: title, legend, the chart, and its table view.
export function ChartCard({ id, title, sub, legend, legendShape, table, empty, children }) {
  return (
    <section className="vg-card stack viz-card" aria-labelledby={id}>
      <div className="card-head">
        <h3 id={id}>{title}</h3>
        {sub && <span className="card-sub">{sub}</span>}
      </div>
      {empty ? (
        <p className="dim viz-empty">{empty}</p>
      ) : (
        <>
          <Legend items={legend} shape={legendShape} />
          {children}
          {table && (
            <details className="viz-table">
              <summary>Show the numbers</summary>
              <div className="vg-table-wrap">
                <table className="vg-table">
                  <thead>
                    <tr>
                      {table.head.map((h) => (
                        <th key={h} scope="col">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {table.rows.map((r, i) => (
                      <tr key={i}>
                        {r.map((c, j) =>
                          j === 0 ? (
                            <th key={j} scope="row">
                              {c}
                            </th>
                          ) : (
                            <td key={j}>{c}</td>
                          ),
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </>
      )}
    </section>
  );
}

// Stacked columns over time: [{ label, values: { key: n } }], series in stack order.
export function StackedColumns({ data, series, label }) {
  const [tip, setTip] = useState(null);
  const [ref, W] = useWidth();
  const H = 200, L = 34, R = 6, T = 10, B = 22;
  const pw = W - L - R, ph = H - T - B;
  const totals = data.map((d) => series.reduce((a, s) => a + (d.values[s.key] || 0), 0));
  const { top, list } = ticks(Math.max(...totals, 0));
  const band = pw / Math.max(data.length, 1);
  const cw = Math.max(2, Math.min(24, band * 0.62));
  const y = (v) => T + ph - (v / top) * ph;
  const show = (i) => {
    const d = data[i];
    setTip({ x: ((L + band * i + band / 2) / W) * 100, y: 0, title: d.label, rows: series.map((s) => ({ label: s.label, value: fmt(d.values[s.key] || 0), color: s.color })) });
  };
  const xLabels = new Set([0, Math.floor((data.length - 1) / 2), data.length - 1]);
  return (
    <div className="viz-wrap" ref={ref} onPointerLeave={() => setTip(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="group" aria-label={label}>
        <g className="viz-grid">
          {list.map((v) => (
            <g key={v}>
              <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} />
              <text x={L - 6} y={y(v) + 4} textAnchor="end">
                {fmt(v)}
              </text>
            </g>
          ))}
        </g>
        {data.map((d, i) => {
          const x = L + band * i + (band - cw) / 2;
          let acc = 0;
          const segs = series.filter((s) => (d.values[s.key] || 0) > 0);
          return (
            <g key={d.label} className="viz-col" tabIndex={0} aria-label={`${d.label}: ${series.map((s) => `${s.label} ${d.values[s.key] || 0}`).join(', ')}`}
              onPointerEnter={() => show(i)} onFocus={() => show(i)} onBlur={() => setTip(null)}>
              <rect className="viz-hit" x={L + band * i} y={T} width={band} height={ph} />
              {segs.map((s, k) => {
                const v = d.values[s.key];
                const y0 = y(acc + v);
                const h = y(acc) - y0 - (k > 0 ? 2 : 0);
                acc += v;
                return k === segs.length - 1 ? <path key={s.key} d={roundTop(x, y0, cw, Math.max(h, 1), 4)} fill={s.color} /> : <rect key={s.key} x={x} y={y0} width={cw} height={Math.max(h, 1)} fill={s.color} />;
              })}
              {xLabels.has(i) && (
                <text className="viz-axis-x" x={L + band * i + band / 2} y={H - 6} textAnchor="middle">
                  {d.label}
                </text>
              )}
            </g>
          );
        })}
        <line className="viz-base" x1={L} x2={W - R} y1={T + ph} y2={T + ph} />
      </svg>
      <Tip tip={tip} />
    </div>
  );
}

// Horizontal bars, one row per item, stacked when there are several series:
// rows [{ label, values: { key: n } }]. A single series is plain bars.
export function HBars({ rows, series, unit = '' }) {
  const [tip, setTip] = useState(null);
  const totals = rows.map((r) => series.reduce((a, s) => a + (r.values[s.key] || 0), 0));
  const max = Math.max(...totals, 1);
  const show = (i) => setTip({ x: 50, y: 0, title: rows[i].label, rows: series.map((s) => ({ label: s.label, value: `${fmt(rows[i].values[s.key] || 0, 1)}${unit}`, color: s.color })) });
  return (
    <div className="viz-wrap" onPointerLeave={() => setTip(null)}>
      <ul className="viz-hbars">
        {rows.map((r, i) => (
          <li key={r.label} tabIndex={0} aria-label={`${r.label}: ${series.map((s) => `${s.label} ${r.values[s.key] || 0}${unit}`).join(', ')}`}
            onPointerEnter={() => show(i)} onFocus={() => show(i)} onBlur={() => setTip(null)}>
            <span className="viz-hbars__label">{r.label}</span>
            <span className="viz-hbars__track">
              <span className="viz-hbars__bar" style={{ width: `${(totals[i] / max) * 100}%` }}>
                {series.filter((s) => (r.values[s.key] || 0) > 0).map((s) => (
                  <span key={s.key} className="viz-hbars__seg" style={{ flexGrow: r.values[s.key], background: s.color }} />
                ))}
              </span>
              <span className="viz-hbars__value">{fmt(totals[i], 1)}{unit}</span>
            </span>
          </li>
        ))}
      </ul>
      <Tip tip={tip} />
    </div>
  );
}

// One whole split into parts: [{ key, label, n, color }].
export function Segmented({ parts, label }) {
  const total = parts.reduce((a, p) => a + p.n, 0);
  return (
    <div className="viz-seg" role="img" aria-label={`${label}: ${parts.map((p) => `${p.label} ${p.n}`).join(', ')}`}>
      {total === 0 ? <span className="viz-seg__empty" /> : parts.filter((p) => p.n > 0).map((p) => <span key={p.key} style={{ flexGrow: p.n, background: p.color }} title={`${p.label}: ${p.n}`} />)}
    </div>
  );
}

// A meter: have against want, the track a lighter step of the same hue.
export function Meter({ label, have, want, color }) {
  const pct = want > 0 ? Math.min(100, (have / want) * 100) : 0;
  return (
    <div className="viz-meter">
      <span className="viz-meter__label">{label}</span>
      <span className="viz-meter__track" style={{ '--c': color }} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={want} aria-valuenow={have}>
        <span className="viz-meter__fill" style={{ width: `${pct}%` }} />
      </span>
      <span className="viz-meter__value">
        {have} of {want}
      </span>
    </div>
  );
}

// Lines over time: series [{ key, label, color, points: [{ t, v }] }]; a null
// v breaks the line. Crosshair and tooltip on hover; arrow keys when focused.
export function LineChart({ series, label, unit = '', digits = 0 }) {
  const [idx, setIdx] = useState(null);
  const [ref, W] = useWidth();
  const H = 190, L = 40, R = 10, T = 10, B = 22;
  const pw = W - L - R, ph = H - T - B;
  const times = [...new Set(series.flatMap((s) => s.points.map((p) => p.t)))].sort((a, b) => a - b);
  if (!times.length) return <div className="viz-wrap" ref={ref} />; // keep the ref: the width is measured before data arrives
  const t0 = times[0], t1 = times.at(-1) === t0 ? t0 + 1 : times.at(-1);
  const vals = series.flatMap((s) => s.points.map((p) => p.v)).filter((v) => v !== null && v !== undefined);
  const { top, list } = ticks(Math.max(...vals, 0));
  const x = (t) => L + ((t - t0) / (t1 - t0)) * pw;
  const y = (v) => T + ph - (v / top) * ph;
  const path = (pts) => {
    let d = '';
    let pen = false;
    for (const p of pts) {
      if (p.v === null || p.v === undefined) {
        pen = false;
        continue;
      }
      d += `${pen ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`;
      pen = true;
    }
    return d;
  };
  const at = (s, t) => s.points.find((p) => p.t === t)?.v;
  const pick = (clientX, rect) => {
    const tx = t0 + (((clientX - rect.left) / rect.width) * W - L) / pw * (t1 - t0);
    let best = 0;
    times.forEach((t, i) => { if (Math.abs(t - tx) < Math.abs(times[best] - tx)) best = i; });
    setIdx(best);
  };
  const cur = idx === null ? null : times[idx];
  const tip = cur === null ? null : { x: (x(cur) / W) * 100, y: 0, title: clock(cur), rows: series.map((s) => ({ label: s.label, value: at(s, cur) === undefined || at(s, cur) === null ? '–' : `${fmt(at(s, cur), digits)}${unit}`, color: s.color })) };
  return (
    <div className="viz-wrap" ref={ref} onPointerLeave={() => setIdx(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={label} tabIndex={0}
        onPointerMove={(e) => pick(e.clientX, e.currentTarget.getBoundingClientRect())}
        onFocus={() => setIdx(times.length - 1)} onBlur={() => setIdx(null)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') setIdx((i) => Math.max(0, (i ?? times.length) - 1));
          if (e.key === 'ArrowRight') setIdx((i) => Math.min(times.length - 1, (i ?? -1) + 1));
        }}>
        <g className="viz-grid">
          {list.map((v) => (
            <g key={v}>
              <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} />
              <text x={L - 6} y={y(v) + 4} textAnchor="end">
                {fmt(v, v < 10 ? 1 : 0)}
              </text>
            </g>
          ))}
          <text x={L} y={H - 6}>{clock(t0)}</text>
          <text x={W - R} y={H - 6} textAnchor="end">{clock(t1)}</text>
        </g>
        <line className="viz-base" x1={L} x2={W - R} y1={T + ph} y2={T + ph} />
        {series.map((s) => (
          <path key={s.key} className="viz-line" d={path(s.points)} stroke={s.color} />
        ))}
        {series.map((s) => {
          const last = [...s.points].reverse().find((p) => p.v !== null && p.v !== undefined);
          return last ? <circle key={s.key} className="viz-dot" cx={x(last.t)} cy={y(last.v)} r={4} fill={s.color} /> : null;
        })}
        {cur !== null && <line className="viz-cross" x1={x(cur)} x2={x(cur)} y1={T} y2={T + ph} />}
      </svg>
      <Tip tip={tip} />
    </div>
  );
}
