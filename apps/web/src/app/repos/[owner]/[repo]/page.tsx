import { notFound } from 'next/navigation';
import { requirePageSession } from '@/features/auth/guard';
import { RunList } from '@/features/repos/RunList';
import { NotAccessible, requireRepo } from '@/features/repos/repos';
import { listShardRefs } from '@/features/runs/runview';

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
  return (
    <>
      <p>
        <a href="/repos">Repositories</a> / {owner}/{repo}
      </p>
      <h1>
        {owner}/{repo}
      </h1>
      <p>{shards ? `${shards.refs.length} recorded attempt(s) on ${cfg.dataBranch}.` : `No ${cfg.dataBranch} branch yet. Add the Flakeprint action to a workflow.`}</p>
      <h2>Recent workflow runs</h2>
      <RunList owner={owner} repo={repo} runs={runs} recordedRunIds={new Set((shards?.refs ?? []).map((s) => s.runId))} />
    </>
  );
}
