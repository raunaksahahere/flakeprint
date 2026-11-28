import { Badge, Panel } from '@/components/ui';
import type { WorkflowRun } from '@/lib/github';

/** Recent workflow runs of a repository, marking the ones Flakeprint has recorded. */
export function RunList({ owner, repo, runs, recordedRunIds }: { owner: string; repo: string; runs: WorkflowRun[]; recordedRunIds: Set<string> }) {
  if (runs.length === 0) return <Panel>No workflow runs.</Panel>;
  return (
    <ul aria-label="workflow runs">
      {runs.map((r) => (
        <li key={r.id}>
          <a href={`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/runs/${r.id}`}>
            {r.name ?? 'workflow'} #{r.run_number}
          </a>{' '}
          <Badge>{r.status === 'completed' ? (r.conclusion ?? 'completed') : (r.status ?? 'unknown')}</Badge> {r.display_title ?? ''} · <code>{r.head_sha.slice(0, 7)}</code> · attempt {r.run_attempt}
          {recordedRunIds.has(String(r.id)) ? ' · Flakeprint data' : ''}
        </li>
      ))}
    </ul>
  );
}
