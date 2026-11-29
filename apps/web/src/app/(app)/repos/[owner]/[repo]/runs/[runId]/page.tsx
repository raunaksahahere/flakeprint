import { notFound } from 'next/navigation';
import { requirePageSession } from '@/features/auth/guard';
import { NotAccessible, requireRepo } from '@/features/repos/repos';
import LiveRun from '@/features/runs/LiveRun';
import { RepoNav } from '@/features/history/RepoNav';
import { RerunTests } from '@/features/actions/sections';

export const dynamic = 'force-dynamic';

export default async function RunPage({ params, searchParams }: { params: Promise<{ owner: string; repo: string; runId: string }>; searchParams: Promise<{ attempt?: string }> }) {
  const { owner, repo, runId } = await params;
  const { attempt } = await searchParams;
  if (!/^\d{1,20}$/.test(runId)) notFound();
  const { gh } = await requirePageSession(`/repos/${owner}/${repo}/runs/${runId}${attempt ? `?attempt=${attempt}` : ''}`);
  try {
    await requireRepo(gh, owner, repo);
  } catch (e) {
    if (e instanceof NotAccessible) notFound();
    throw e;
  }
  // For the re-run buttons; the live view below loads (and polls) the run on its own.
  const run = await gh.getRun(owner, repo, runId).catch(() => undefined);
  return (
    <main id="main" className="center-canvas product-page">
      <RepoNav owner={owner} repo={repo} current={`Run ${runId}`} />
      {run ? (
        <section className="rerun-panel">
          <h2>Re-run tests on the same commit</h2>
          <RerunTests gh={gh} owner={owner} repo={repo} run={run} />
        </section>
      ) : null}
      <LiveRun owner={owner} repo={repo} runId={runId} attempt={attempt && /^\d{1,4}$/.test(attempt) ? Number(attempt) : undefined} />
    </main>
  );
}
