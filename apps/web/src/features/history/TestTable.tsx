'use client';
import { useEffect, useMemo, useRef, useState } from 'react';

export interface TestRow {
  idHash: string;
  name: string;
  file: string;
  health: string;
  owners: string;
  rate: number;
  lower: number;
  upper: number;
  shown: boolean;
  executions: number;
  failures: number;
  lastFailure: string;
  ciMinutesLost: number;
  severity: number;
  trendPct: number;
}

const COLS: Array<[keyof TestRow, string]> = [
  ['name', 'Test'],
  ['health', 'State'],
  ['rate', 'Flake rate'],
  ['executions', 'Runs'],
  ['failures', 'Failures'],
  ['lastFailure', 'Last failure'],
  ['ciMinutesLost', 'CI min lost'],
  ['trendPct', 'Duration trend'],
  ['severity', 'Severity'],
];

const pct = (x: number) => `${(x * 100).toFixed(x < 0.1 ? 1 : 0)}%`;

export function TestTable({ rows, base, initialState, initialQuery }: { rows: TestRow[]; base: string; initialState: string; initialQuery: string }) {
  const [state, setState] = useState(initialState);
  const [q, setQ] = useState(initialQuery);
  const [sort, setSort] = useState<{ key: keyof TestRow; desc: boolean }>({ key: 'severity', desc: true });
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === '/' && t.tagName !== 'INPUT' && t.tagName !== 'TEXTAREA') {
        e.preventDefault();
        search.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const u = new URL(window.location.href);
    if (state) u.searchParams.set('state', state);
    else u.searchParams.delete('state');
    if (q) u.searchParams.set('q', q);
    else u.searchParams.delete('q');
    window.history.replaceState(null, '', u);
  }, [state, q]);

  const shown = useMemo(() => {
    const needle = q.toLowerCase();
    const list = rows.filter((r) => (!state || r.health === state) && (!needle || `${r.name} ${r.file} ${r.owners}`.toLowerCase().includes(needle)));
    const { key, desc } = sort;
    return list.sort((a, b) => {
      const x = a[key];
      const y = b[key];
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
      return desc ? -c : c;
    });
  }, [rows, state, q, sort]);

  return (
    <>
      <div className="filters" role="search">
        <label>
          Search <input ref={search} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="name, file or owner  (press /)" aria-keyshortcuts="/" />
        </label>{' '}
        <label>
          State{' '}
          <select value={state} onChange={(e) => setState(e.target.value)}>
            <option value="">all</option>
            <option value="flaky">flaky</option>
            <option value="broken">broken</option>
            <option value="recovered">recovered</option>
            <option value="healthy">healthy</option>
          </select>
        </label>{' '}
        <span aria-live="polite">{shown.length} test(s)</span>
      </div>
      <div className="table-wrap">
        <table aria-label="tests">
          <thead>
            <tr>
              {COLS.map(([k, label]) => (
                <th key={k} aria-sort={sort.key === k ? (sort.desc ? 'descending' : 'ascending') : 'none'}>
                  <button type="button" className="link" onClick={() => setSort((s) => ({ key: k, desc: s.key === k ? !s.desc : typeof rows[0]?.[k] === 'number' }))}>
                    {label}
                    {sort.key === k ? (sort.desc ? ' ↓' : ' ↑') : ''}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.slice(0, 500).map((r) => (
              <tr key={r.idHash}>
                <td>
                  <a href={`${base}/tests/${r.idHash}`}>{r.name}</a>
                  <br />
                  <small>
                    <code>{r.file}</code>
                    {r.owners ? ` · ${r.owners}` : ''}
                  </small>
                </td>
                <td>{r.health}</td>
                <td>{r.shown ? `${pct(r.rate)} (${pct(r.lower)}–${pct(r.upper)})` : <small>not enough runs</small>}</td>
                <td>{r.executions}</td>
                <td>{r.failures}</td>
                <td>{r.lastFailure ? r.lastFailure.slice(0, 10) : '—'}</td>
                <td>{r.ciMinutesLost}</td>
                <td>{r.trendPct ? `${r.trendPct > 0 ? '+' : ''}${r.trendPct}%` : '—'}</td>
                <td>{r.severity}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {shown.length > 500 ? <p>Showing the first 500. Use search or export for the rest.</p> : null}
    </>
  );
}
