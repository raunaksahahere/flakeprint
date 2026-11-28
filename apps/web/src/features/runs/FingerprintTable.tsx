import type { FingerprintCluster } from '@flakeprint/core';
import { Table } from '@/components/ui';

/** Failures on this commit grouped by error fingerprint. */
export function FingerprintTable({ clusters }: { clusters: FingerprintCluster[] }) {
  if (clusters.length === 0) return <p>No failures on this commit.</p>;
  return (
    <Table label="fingerprints" head={['Fingerprint', 'Kind (heuristic)', 'Occurrences', 'Tests', 'Sample']}>
      {clusters.map((c) => (
        <tr key={c.fingerprint}>
          <td>
            <code>{c.fingerprint}</code>
            {c.nearDuplicates.length ? <div>similar: {c.nearDuplicates.join(', ')}</div> : null}
          </td>
          <td>{c.failureKind ?? '-'}</td>
          <td>{c.occurrences}</td>
          <td>{c.tests.length}</td>
          <td>
            <code>{c.sampleMessage ?? ''}</code>
          </td>
        </tr>
      ))}
    </Table>
  );
}
