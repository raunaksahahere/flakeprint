import type { Finding } from '@flakeprint/core';
import { Badge, Table } from '@/components/ui';
import { STATE_LABEL } from './format';

/** One finding: what was observed and the exact runs behind it. */
export function FindingCard({ finding: f }: { finding: Finding }) {
  const message = f.evidence.find((e) => e.message)?.message;
  return (
    <details open={f.state === 'confirmed-flaky'}>
      <summary>
        <Badge>{STATE_LABEL[f.state]}</Badge> <b>{f.name}</b> <code>{f.file}</code> <code>{f.pattern}</code>
      </summary>
      <p>{f.explanation}</p>
      <p>
        Confidence: {f.confidence}. Settings: <code>{f.settingsKey}</code>. Fingerprints:{' '}
        {f.fingerprints.length ? f.fingerprints.map((x) => <code key={x}>{x} </code>) : 'none'}
        {f.fingerprintChanged ? ' (fingerprint changed)' : ''}
      </p>
      <Table label="evidence" head={['Outcome', 'Run / attempt', 'Relation', 'Commit', 'Fingerprint', 'Links']}>
        {f.evidence.map((e) => (
          <tr key={`${e.runId}-${e.runAttempt}-${e.jobKey}`}>
            <td>{e.outcome}</td>
            <td>
              run {e.runId} #{e.runAttempt}
            </td>
            <td>{e.relation}</td>
            <td>
              <code>{e.sha.slice(0, 7)}</code>
            </td>
            <td>
              <code>{e.fingerprint ?? '-'}</code>
            </td>
            <td>
              <a href={e.links.attempt}>attempt</a>
              {e.links.job ? (
                <>
                  {' · '}
                  <a href={e.links.job}>job</a>
                </>
              ) : null}
            </td>
          </tr>
        ))}
      </Table>
      {message ? <pre>{message}</pre> : null}
      {f.missingIn.length ? <p>Missing from report in: {f.missingIn.map((m) => `run ${m.runId} #${m.runAttempt}`).join(', ')}</p> : null}
      {f.otherSettings.length ? <p>Same commit, other settings (not compared): {f.otherSettings.map((o) => `${o.settingsKey} ${o.outcomes}`).join('; ')}</p> : null}
    </details>
  );
}
