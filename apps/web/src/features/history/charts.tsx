/** Dependency-free SVG charts. Colours use currentColor so they follow light/dark. */

export function Sparkline({ values, label, width = 240, height = 40, marks }: { values: number[]; label: string; width?: number; height?: number; marks?: boolean[] }) {
  if (!values.length) return <span>no data</span>;
  const max = Math.max(...values, 1);
  const step = values.length > 1 ? width / (values.length - 1) : width;
  const pts = values.map((v, i) => `${(i * step).toFixed(1)},${(height - 2 - (v / max) * (height - 4)).toFixed(1)}`);
  return (
    <svg role="img" aria-label={label} width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="chart">
      <title>{label}</title>
      <polyline points={pts.join(' ')} fill="none" stroke="currentColor" strokeWidth="1.5" />
      {marks?.map((m, i) => (m ? <circle key={i} cx={i * step} cy={height - 2 - (values[i]! / max) * (height - 4)} r="2.5" className="fail" /> : null))}
    </svg>
  );
}

/** One square per execution, oldest → newest. Failures are filled. */
export function Timeline({ items, label }: { items: Array<{ failed: boolean; title: string; href?: string }>; label: string }) {
  const size = 9;
  const shown = items.slice(-120);
  return (
    <svg role="img" aria-label={label} width={Math.max(1, shown.length) * (size + 2)} height={size + 2} className="chart">
      <title>{label}</title>
      {shown.map((it, i) => {
        const rect = <rect x={i * (size + 2)} y={1} width={size} height={size} className={it.failed ? 'fail' : 'pass'} />;
        return (
          <g key={i}>
            <title>{it.title}</title>
            {it.href ? <a href={it.href}>{rect}</a> : rect}
          </g>
        );
      })}
    </svg>
  );
}

export function Bars({ rows, label }: { rows: Array<{ key: string; value: number; secondary?: number }>; label: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  const h = 18;
  const w = 220;
  return (
    <svg role="img" aria-label={label} width={w + 60} height={rows.length * (h + 4)} className="chart">
      <title>{label}</title>
      {rows.map((r, i) => (
        <g key={r.key} transform={`translate(0 ${i * (h + 4)})`}>
          <title>{`${r.key}: ${r.value}`}</title>
          <rect x={0} y={0} width={(r.value / max) * w} height={h} className="bar" />
          {r.secondary !== undefined ? <rect x={0} y={h - 5} width={(r.secondary / max) * w} height={5} className="fail" /> : null}
          <text x={(r.value / max) * w + 4} y={h - 5} fontSize="11" fill="currentColor">
            {r.value}
          </text>
        </g>
      ))}
    </svg>
  );
}
