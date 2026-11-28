import { notFound } from 'next/navigation';
import { requirePageSession } from '@/lib/auth';
import { NotAccessible, requireRepo } from '@/lib/repos';
import { listShardRefs } from '@/lib/runview';

export const dynamic = 'force-dynamic';

export default async function RepoPage({ params }: { params: Promise<{ owner: string; repo: string }> }) {
  const { owner, repo } = await params;
  const { gh, cfg } = await requirePageSession(`/repos/${owner}/${repo}`);
  try {
    await requireRepo(gh, owner, repo);
  } catch (e) {
    if (e instanceof NotAccessible) notFound();
    throw e;
  }
  const [runs, shards] = await Promise.all([gh.listRuns(owner, repo, 30), listShardRefs(gh, owner, repo, cfg.dataBranch)]);
  const recorded = new Set((shards?.refs ?? []).map((s) => `${s.runId}-${s.runAttempt}`));
  const recordedRuns = new Set((shards?.refs ?? []).map((s) => s.runId));
  return (
    <>
      <h1>{owner}/{repo}</h1>
      <p className="muted">
        {shards ? `${shards.refs.length} recorded attempt(s) on ${cfg.dataBranch}.` : `No ${cfg.dataBranch} branch yet — add the Flakeprint action to a workflow.`}
      </p>
      <h2>Recent workflow runs</h2>
      {runs.length === 0 ? (
        <div className="panel">No workflow runs.</div>
      ) : (
        <ul className="list" aria-label="workflow runs">
          {runs.map((r) => {
            const state = r.status === 'completed' ? (r.conclusion ?? 'completed') : (r.status ?? 'unknown');
            return (
              <li key={r.id}>
                <span>
                  <a href={`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/runs/${r.id}`}>
                    {r.name ?? 'workflow'} #{r.run_number}
                  </a>{' '}
                  <span className="muted">{r.display_title ?? ''} · <code>{r.head_sha.slice(0, 7)}</code> · attempt {r.run_attempt}</span>
                </span>
                <span>
                  {recordedRuns.has(String(r.id)) ? <span className="badge s-healthy" title={recorded.has(`${r.id}-${r.run_attempt}`) ? 'latest attempt recorded' : 'earlier attempt recorded'}>Flakeprint data</span> : null}{' '}
                  <span className={`badge s-${state}`}>{state}</span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
