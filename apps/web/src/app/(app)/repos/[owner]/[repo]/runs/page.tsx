import { RepoActions, RepoActivity } from '@/features/actions/sections';
import { RepoNav } from '@/features/history/RepoNav';
import { repoPage } from '@/features/history/repoPage';
import { RunList } from '@/features/repos/RunList';
import { listShardRefs } from '@/features/runs/runview';

export const dynamic = 'force-dynamic';

export default async function RunsPage({ params }: { params: Promise<{ owner: string; repo: string }> }) {
  const { owner, repo, gh, cfg } = await repoPage(params, '/runs');
  const [runs, shards] = await Promise.all([gh.listRuns(owner, repo, 30), listShardRefs(gh, owner, repo, cfg.dataBranch)]);
  return (
    <main id="main" className="center-canvas product-page">
      <RepoNav owner={owner} repo={repo} current="Runs" />
      <h1>Recent workflow runs</h1>
      <p>{shards ? `${shards.refs.length} recorded attempt(s) on ${cfg.dataBranch}.` : `No ${cfg.dataBranch} branch yet. Add the Flakeprint action to a workflow.`}</p>
      <RunList owner={owner} repo={repo} runs={runs} recordedRunIds={new Set((shards?.refs ?? []).map((s) => s.runId))} />
      <h2>Actions</h2>
      <RepoActions gh={gh} owner={owner} repo={repo} />
      <RepoActivity gh={gh} owner={owner} repo={repo} />
    </main>
  );
}
