'use client';

import { useState } from 'react';
import type { FindingState, FindingView } from './summary';

/** Commit findings with state tabs; each row expands to its explanation and evidence on hover/focus. */
export function CommitFindings({ findings, states, base }: { findings: FindingView[]; states: Array<{ id: FindingState; label: string }>; base: string }) {
  const [filter, setFilter] = useState<'all' | FindingState>('all');
  const shown = findings.filter((f) => filter === 'all' || f.state === filter);
  return (
    <>
      <div className="work-head">
        <h2 className="block-title" style={{ margin: 0 }}>
          Commit Findings<span className="block-sup">({shown.length})</span>
        </h2>
        <div className="tab-pills">
          <button type="button" className={`tab-pill${filter === 'all' ? ' active' : ''}`} onClick={() => setFilter('all')}>
            <span>All</span>
            <span className="count-badge tabular">{findings.length}</span>
          </button>
          {states.map((s) => (
            <button key={s.id} type="button" className={`tab-pill${filter === s.id ? ' active' : ''}`} onClick={() => setFilter(s.id)}>
              {s.label}
              <span className="count-badge tabular">{findings.filter((f) => f.state === s.id).length}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="work-list">
        {shown.length === 0 ? <div className="panel-white">No {filter === 'all' ? '' : `${states.find((s) => s.id === filter)?.label.toLowerCase()} `}findings in the recent recorded commits.</div> : null}
        {shown.map((f) => (
          <div key={`${f.idHash}|${f.settingsKey}`} className="work-row commit-finding-card" tabIndex={0} data-search={`${f.name} ${f.file} ${f.settingsKey} ${f.label}`}>
            <div className="work-row-top">
              <div style={{ minWidth: 0 }}>
                <div className="work-path">
                  {f.label} · <code>{f.settingsKey}</code>
                </div>
                <a className="work-title" href={`${base}/tests/${f.idHash}`}>
                  {f.name}
                </a>
              </div>
              <span className="work-meta tabular">{f.evidence.length} runs</span>
              <span className="work-meta">
                <code>{f.sha.slice(0, 7)}</code>
              </span>
            </div>

            <div className="commit-finding-expand">
              <div className="commit-finding-expl">
                {f.explanation} <span style={{ opacity: 0.7 }}>· {f.pattern} · confidence {f.confidence}</span>
              </div>
              <table className="ev-table">
                <thead>
                  <tr>
                    <th>Outcome</th>
                    <th>Run / Attempt</th>
                    <th>Relation</th>
                    <th>Commit</th>
                    <th>Fingerprint</th>
                  </tr>
                </thead>
                <tbody>
                  {f.evidence.map((ev, i) => (
                    <tr key={`${ev.runId}-${ev.runAttempt}-${i}`}>
                      <td>
                        <strong>{ev.outcome}</strong>
                      </td>
                      <td className="tabular">
                        <a href={ev.href} className="ev-link">
                          run {ev.runId} #{ev.runAttempt}
                        </a>
                      </td>
                      <td>{ev.relation}</td>
                      <td>
                        <code>{ev.sha.slice(0, 7)}</code>
                      </td>
                      <td>
                        <code>{ev.fingerprint ?? '—'}</code>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
