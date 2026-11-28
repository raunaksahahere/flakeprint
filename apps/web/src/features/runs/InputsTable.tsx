import { Table } from '@/components/ui';
import type { FlakeprintView } from './runview';

/** The recorded attempts the report was computed from. */
export function InputsTable({ attempts }: { attempts: FlakeprintView['recordedAttempts'] }) {
  return (
    <Table label="inputs" head={['Attempt', 'Job', 'Test step', 'Counts', 'Reports', 'Settings', 'Recorded']}>
      {attempts.map((a) => (
        <tr key={`${a.runId}-${a.runAttempt}-${a.jobKey}`}>
          <td>
            <a href={a.links.attempt}>
              run {a.runId} #{a.runAttempt}
            </a>
          </td>
          <td>{a.links.job ? <a href={a.links.job}>{a.job}</a> : a.job}</td>
          <td>{a.testOutcome}</td>
          <td>
            {a.counts.total} total, {a.counts.passed} passed, {a.counts.failed + a.counts.error} failed, {a.counts.skipped} skipped
          </td>
          <td>
            <code>{a.reports.join(', ') || '-'}</code>
          </td>
          <td>
            <code title={JSON.stringify(a.settings)}>{a.settingsKey}</code>
          </td>
          <td>{new Date(a.recordedAt).toLocaleString()}</td>
        </tr>
      ))}
    </Table>
  );
}
