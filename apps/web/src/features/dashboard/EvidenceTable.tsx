import type { FindingView } from './summary';

/** Executions behind one finding: outcome, run/attempt (linked), relation, commit, fingerprint. */
export function EvidenceTable({ finding }: { finding: FindingView }) {
  return (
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
        {finding.evidence.map((ev, i) => (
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
  );
}
