import { useState } from 'react';

const SERIES = [
  { key: 'ok', label: 'Answered', color: '#1d5fbf' },
  { key: 'late', label: 'Answered late', color: '#d98a1f' },
  { key: 'missed', label: 'Missed or asked for help', color: '#c3282d' },
] as const;
type Day = { day: string; ok: number; late: number; missed: number };

/** Daily check-in outcomes for the last 14 days, as stacked columns with a table behind them. */
export function CheckinChart({ rows }: { rows: { day: string; status: string; n: number }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const days: Day[] = Array.from({ length: 14 }, (_, i) => {
    const day = new Date(Date.now() - (13 - i) * 86_400_000).toISOString().slice(0, 10);
    const n = (...s: string[]) => rows.filter((r) => r.day === day && s.includes(r.status)).reduce((t, r) => t + r.n, 0);
    return { day, ok: n('confirmed'), late: n('confirmed_late'), missed: n('missed', 'help_requested') };
  });
  const total = (d: Day) => d.ok + d.late + d.missed;
  const top = Math.max(4, ...days.map(total));
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 5000, 10000].find((s) => top / s <= 4) ?? Math.ceil(top / 4);
  const max = Math.ceil(top / step) * step;
  const [W, H, L, B] = [720, 220, 40, 26];
  const y = (v: number) => (H - B) - (v / max) * (H - B - 10);
  const band = (W - L) / 14;
  const label = (d: string) => new Date(`${d}T12:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  if (!days.some(total)) return <p className="muted">No check-ins in the last 14 days.</p>;
  return (
    <>
      <div className="legend">{SERIES.map((s) => <span key={s.key}><i style={{ background: s.color }} />{s.label}</span>)}</div>
      <div className="chart">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Check-ins per day by outcome. The table below has the numbers." width="100%">
          {Array.from({ length: max / step + 1 }, (_, i) => i * step).map((v) => <g key={v}><line x1={L} x2={W} y1={y(v)} y2={y(v)} stroke="#cfdcee" /><text x={L - 8} y={y(v) + 4} textAnchor="end">{v.toLocaleString()}</text></g>)}
          {days.map((d, i) => {
            const x = L + i * band + (band - 22) / 2;
            const last = [...SERIES].reverse().find((s) => d[s.key])?.key;
            let base = 0;
            return (
              <g key={d.day} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
                <rect x={L + i * band} y={0} width={band} height={H - B} fill={hover === i ? '#e8f0fb' : 'transparent'} />
                {SERIES.map((s) => {
                  if (!d[s.key]) return null;
                  const bottom = y(base) - (base ? 2 : 0);
                  base += d[s.key];
                  const t = y(base);
                  const r = s.key === last ? Math.min(4, bottom - t) : 0;
                  return <path key={s.key} fill={s.color} d={`M${x} ${bottom}V${t + r}Q${x} ${t} ${x + r} ${t}H${x + 22 - r}Q${x + 22} ${t} ${x + 22} ${t + r}V${bottom}Z`} />;
                })}
                {i % 2 === 1 && <text x={x + 11} y={H - 8} textAnchor="middle">{label(d.day)}</text>}
              </g>
            );
          })}
        </svg>
        {hover !== null && <div className="tip" style={{ left: `${((L + (hover + 0.5) * band) / W) * 100}%`, top: `${(y(total(days[hover])) / H) * 100}%` }}>
          <b>{label(days[hover].day)}</b>{SERIES.map((s) => <div key={s.key}>{s.label}: {days[hover][s.key]}</div>)}</div>}
      </div>
      <details><summary>Show as a table</summary>
        <table><thead><tr><th>Day (UTC)</th>{SERIES.map((s) => <th key={s.key}>{s.label}</th>)}</tr></thead>
          <tbody>{days.map((d) => <tr key={d.day}><td>{label(d.day)}</td>{SERIES.map((s) => <td className="num" key={s.key}>{d[s.key]}</td>)}</tr>)}</tbody></table></details>
    </>
  );
}
