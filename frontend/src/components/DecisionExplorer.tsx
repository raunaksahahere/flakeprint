import { useState } from 'react';
import { STATE_SPECS, type FlakeState } from '../data/flakeprintData';

export function DecisionExplorer() {
  const [selected, setSelected] = useState<FlakeState>('confirmed-flaky');
  const active = STATE_SPECS.find((s) => s.id === selected) ?? STATE_SPECS[0];
  const { sampleTest } = active;

  return (
    <div className="explorer-grid">
      <div className="state-list" role="tablist" aria-label="Flakeprint decision states">
        {STATE_SPECS.map((spec) => {
          const isActive = spec.id === active.id;
          return (
            <button
              key={spec.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              className={`state-btn${isActive ? ' active' : ''}`}
              onClick={() => setSelected(spec.id)}
            >
              <div className="state-btn-head">
                <span className="state-name">{spec.label}</span>
                <span className="state-badge">{spec.id}</span>
              </div>
              <span className="state-rule">{spec.rule}</span>
            </button>
          );
        })}
      </div>

      <div className="explorer-detail" role="tabpanel" aria-label={active.label}>
        <div className="detail-meta">
          <span className="sample-tag">Sample run</span>
          <span className="tabular" style={{ fontSize: '13px', color: 'var(--ink-secondary)' }}>
            Confidence: <strong>{sampleTest.confidence}</strong>
          </span>
        </div>

        <h3 className="detail-test-name">{sampleTest.name}</h3>
        <div className="detail-file">
          <code>{sampleTest.file}</code> · pattern: <code>{sampleTest.pattern}</code>
        </div>

        <p className="detail-explanation">{sampleTest.explanation}</p>

        <div className="kv-strip">
          <div className="kv-item">
            <div className="kv-label">Settings key</div>
            <div className="kv-val">
              <code>{sampleTest.settingsKey}</code>
            </div>
          </div>
          <div className="kv-item">
            <div className="kv-label">Error fingerprint</div>
            <div className="kv-val">
              <code>{sampleTest.fingerprint}</code>
            </div>
          </div>
          <div className="kv-item">
            <div className="kv-label">Evidence entries</div>
            <div className="kv-val tabular">{sampleTest.evidence.length}</div>
          </div>
        </div>

        <div className="table-wrap">
          <table className="swiss-table">
            <thead>
              <tr>
                <th>Outcome</th>
                <th>Run / attempt</th>
                <th>Relation</th>
                <th>Commit</th>
                <th>Fingerprint</th>
              </tr>
            </thead>
            <tbody>
              {sampleTest.evidence.map((ev, idx) => (
                <tr key={`${ev.runId}-${ev.runAttempt}-${idx}`}>
                  <td>
                    <span className={`outcome-pill ${ev.outcome === 'FAIL' ? 'outcome-fail' : 'outcome-pass'}`}>
                      {ev.outcome}
                    </span>
                  </td>
                  <td className="tabular">
                    run {ev.runId} #{ev.runAttempt}
                  </td>
                  <td>{ev.relation}</td>
                  <td>
                    <code>{ev.sha}</code>
                  </td>
                  <td>
                    <code>{ev.fingerprint}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
