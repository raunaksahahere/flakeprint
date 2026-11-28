import type { AnalysisReport } from '@flakeprint/core';
import { Table } from '@/components/ui';

/** Counts per state for one commit. */
export function ReportSummary({ report }: { report: AnalysisReport }) {
  const c = report.counts;
  return (
    <Table label="counts" head={['Confirmed flaky', 'Suspected flaky', 'New failure', 'Broken', 'Recovering', 'Healthy', 'Attempts compared']}>
      <tr>
        <td>{c['confirmed-flaky']}</td>
        <td>{c['suspected-flaky']}</td>
        <td>{c['new-failure']}</td>
        <td>{c.broken}</td>
        <td>{c.recovering}</td>
        <td>{c.healthy}</td>
        <td>{c.executions}</td>
      </tr>
    </Table>
  );
}
