import { notFound } from 'next/navigation';
import { requirePageSession } from '@/features/auth/guard';
import { NotAccessible, requireRepo } from '@/features/repos/repos';
import LiveRun from '@/features/runs/LiveRun';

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
    <>
      <p>
        <a href="/repos">Repositories</a> / <a href={`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`}>{owner}/{repo}</a> / run {runId}
      </p>
      <LiveRun owner={owner} repo={repo} runId={runId} attempt={attempt && /^\d{1,4}$/.test(attempt) ? Number(attempt) : undefined} />
    </>
  );
}
