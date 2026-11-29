import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { requireApiSession } from '@/features/auth/guard';
import { buildLogs } from '@/features/dashboard/logs';
import { NotAccessible, requireRepo } from '@/features/repos/repos';
import { GitHubError } from '@/lib/github';

export const dynamic = 'force-dynamic';

const NAME = /^[A-Za-z0-9_.-]{1,100}$/;

/** Live activity for the project page's log panel (workflow runs, running jobs, recorded attempts). */
export async function GET(req: NextRequest, ctx: { params: Promise<{ owner: string; repo: string }> }) {
  const { owner, repo } = await ctx.params;
  if (!NAME.test(owner) || !NAME.test(repo)) return NextResponse.json({ error: 'bad request' }, { status: 400 });
  const auth = await requireApiSession(req);
  if (!auth.ok) return NextResponse.json({ error: 'signed out' }, { status: 401 });
  try {
    await requireRepo(auth.gh, owner, repo);
    const view = await buildLogs(auth.gh, owner, repo, auth.cfg.dataBranch);
    return auth.persist(NextResponse.json(view, { headers: { 'cache-control': 'no-store' } }));
  } catch (e) {
    if (e instanceof NotAccessible) return auth.persist(NextResponse.json({ error: 'not found' }, { status: 404 }));
    if (e instanceof GitHubError) {
      const status = e.status === 404 ? 404 : e.status === 401 ? 401 : e.status === 403 || e.status === 429 ? 429 : 502;
      return auth.persist(NextResponse.json({ error: status === 429 ? 'GitHub rate limit or permission error; retrying' : e.message }, { status }));
    }
    return auth.persist(NextResponse.json({ error: 'internal error' }, { status: 500 }));
  }
}
