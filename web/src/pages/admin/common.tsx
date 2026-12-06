import { useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';

export function AdminHeader({ title, sub, children }: { title: string; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="page-header">
      <div>
        <h1 className="page-title">{title}</h1>
        {sub && <p className="page-sub">{sub}</p>}
      </div>
      {children && <div className="row">{children}</div>}
    </div>
  );
}

/** List filters kept in the URL so back/forward and reloads keep the view. */
export function useListParams(defaults: Record<string, string> = {}) {
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? defaults[k] ?? '';
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(params);
    if (v && v !== defaults[k]) n.set(k, v);
    else if (v === '' && defaults[k]) n.set(k, '');
    else n.delete(k);
    if (k !== 'page') n.delete('page');
    setParams(n);
  };
  const page = Number(params.get('page') ?? 1);
  return { get, set, page, setPage: (p: number) => set('page', String(p)) };
}

export function SearchBox({ value, onSearch, placeholder, label = 'Search' }: { value: string; onSearch: (v: string) => void; placeholder?: string; label?: string }) {
  const [v, setV] = useState(value);
  return (
    <form
      className="field"
      onSubmit={(e) => {
        e.preventDefault();
        onSearch(v.trim());
      }}
    >
      <label htmlFor="admin-q">{label}</label>
      <div className="row" style={{ flexWrap: 'nowrap' }}>
        <input id="admin-q" className="input" value={v} placeholder={placeholder} onChange={(e) => setV(e.target.value)} />
        <button className="btn outline">Search</button>
      </div>
    </form>
  );
}

export function Select({ id, label, value, onChange, options }: { id: string; label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} className="select" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Single-series bar chart (brand blue, 4px rounded data-ends, hover tooltip, table for screen readers). */
export function BarChart({ data, label }: { data: { date: string; value: number }[]; label: string }) {
  const [hover, setHover] = useState<number | null>(null);
  if (!data.length) return <p className="muted small">No data in this range.</p>;
  const W = 640;
  const H = 180;
  const pad = { l: 36, r: 8, t: 10, b: 22 };
  const max = Math.max(1, ...data.map((d) => d.value));
  const step = (W - pad.l - pad.r) / data.length;
  const bw = Math.max(2, Math.min(28, step - 2));
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - v / max);
  const ticks = [0, Math.round(max / 2), max];
  const labelEvery = Math.ceil(data.length / 8);
  const fmt = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const h = hover !== null ? data[hover] : null;

  return (
    <div style={{ position: 'relative' }}>
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} onMouseLeave={() => setHover(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="#E4E9F2" strokeWidth={1} />
            <text x={pad.l - 6} y={y(t) + 4} fontSize={10} textAnchor="end" fill="#4A5876">
              {t}
            </text>
          </g>
        ))}
        {data.map((d, i) => {
          const x = pad.l + i * step + (step - bw) / 2;
          const top = y(d.value);
          const hgt = H - pad.b - top;
          const r = Math.min(4, bw / 2, hgt);
          return (
            <g key={d.date} onMouseEnter={() => setHover(i)}>
              <rect x={pad.l + i * step} y={pad.t} width={step} height={H - pad.t - pad.b} fill="transparent" />
              {d.value > 0 && (
                <path
                  d={`M${x},${H - pad.b} V${top + r} Q${x},${top} ${x + r},${top} H${x + bw - r} Q${x + bw},${top} ${x + bw},${top + r} V${H - pad.b} Z`}
                  fill={hover === i ? '#0B1F4B' : '#1F5FD6'}
                />
              )}
              {i % labelEvery === 0 && (
                <text x={x + bw / 2} y={H - 6} fontSize={10} textAnchor="middle" fill="#4A5876">
                  {fmt(d.date)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {h && (
        <div
          style={{
            position: 'absolute',
            top: 0,
            left: `${((pad.l + hover! * step + step / 2) / W) * 100}%`,
            transform: 'translateX(-50%)',
            background: '#0B1F4B',
            color: '#fff',
            padding: '4px 10px',
            borderRadius: 6,
            fontSize: 12,
            pointerEvents: 'none',
            whiteSpace: 'nowrap',
          }}
        >
          {fmt(h.date)}: <b>{h.value}</b>
        </div>
      )}
      <table className="sr-only">
        <caption>{label}</caption>
        <tbody>
          {data.map((d) => (
            <tr key={d.date}>
              <th>{d.date}</th>
              <td>{d.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function isoDay(d: Date) {
  return d.toISOString().slice(0, 10);
}
