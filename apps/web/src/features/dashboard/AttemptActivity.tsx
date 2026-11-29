'use client';

import { useState } from 'react';

export interface AttemptBar {
  key: string;
  runId: string;
  runAttempt: number;
  job: string;
  sha: string;
  passed: number;
  failed: number;
  total: number;
}

/** Pass/fail split of the most recently recorded job attempts (oldest → newest). */
export function AttemptActivity({ bars }: { bars: AttemptBar[] }) {
  const [active, setActive] = useState(Math.max(0, bars.length - 1));
  if (!bars.length) {
    return (
      <div className="activity-box" tabIndex={0}>
        <div className="activity-head">
          <span style={{ fontSize: '16px', fontWeight: 600 }}>Attempt activity</span>
        </div>
        <div className="stat-detail-note">No recorded attempts yet.</div>
      </div>
    );
  }
  const pct = (b: AttemptBar) => (b.total ? Math.round((b.passed / b.total) * 100) : 0);
  const cur = bars[Math.min(active, bars.length - 1)]!;
  const max = Math.max(...bars.map((b) => b.total), 1);
  const tip = (b: AttemptBar) => `${b.job} · run ${b.runId} #${b.runAttempt} · ${b.failed ? `${b.failed} failed` : 'all passed'} on ${b.sha.slice(0, 7)}`;
  return (
    <div className="activity-box" tabIndex={0}>
      <div className="activity-head">
        <span style={{ fontSize: '16px', fontWeight: 600 }}>Attempt activity</span>
        <span className="activity-pct-badge tabular">{pct(cur)}% pass</span>
      </div>

      <div className="days-row">
        {bars.map((b, idx) => (
          <button key={b.key} type="button" className={`day-btn${active === idx ? ' active' : ''}`} onClick={() => setActive(idx)} title={tip(b)}>
            <div className="day-k">Run</div>
            <div className="day-v tabular">#{b.runAttempt}</div>
          </button>
        ))}
      </div>

      <div className="bars-stage">
        <div className="bars-cols">
          {bars.map((b, idx) => (
            <div key={b.key} className="bar-col" onClick={() => setActive(idx)}>
              <span className="bar-pct tabular">{pct(b)}%</span>
              <div className="bar-seg" style={{ height: `${Math.max(2, Math.round((b.passed / max) * 68))}px`, background: '#161a1d', opacity: active === idx ? 1 : 0.72 }} />
              <div className="bar-seg" style={{ height: `${Math.round((b.failed / max) * 68)}px`, background: '#d6335c', opacity: active === idx ? 1 : 0.72 }} />
            </div>
          ))}
        </div>
        <div className="chart-tooltip">{tip(cur)}</div>
      </div>

      <div className="stat-expand">
        <div className="stat-big-value tabular">{pct(cur)}%</div>
        <div className="stat-detail-note">
          {cur.passed}/{cur.total} passed · {cur.failed} failed · {cur.job}
        </div>
      </div>
    </div>
  );
}
