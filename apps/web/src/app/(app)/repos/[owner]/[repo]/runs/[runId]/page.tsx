import { notFound } from 'next/navigation';
import { requirePageSession } from '@/features/auth/guard';
import { NotAccessible, requireRepo } from '@/features/repos/repos';
import LiveRun from '@/features/runs/LiveRun';
import { RepoNav } from '@/features/history/RepoNav';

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
  return (
    <main id="main" className="center-canvas product-page">
      <RepoNav owner={owner} repo={repo} current={`Run ${runId}`} />
      <LiveRun owner={owner} repo={repo} runId={runId} attempt={attempt && /^\d{1,4}$/.test(attempt) ? Number(attempt) : undefined} />
    </main>
  );
}
