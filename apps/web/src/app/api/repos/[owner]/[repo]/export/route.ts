import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { DETECTOR_VERSION, repoReportPdf, statsRow, toCsv } from '@flakeprint/core';
import { requireApiSession } from '@/features/auth/guard';
import { loadRepoHistory } from '@/features/history/load';
import { NotAccessible, requireRepo } from '@/features/repos/repos';
import { GitHubError } from '@/lib/github';

export const dynamic = 'force-dynamic';
const NAME = /^[A-Za-z0-9_.-]{1,100}$/;

/** Per-test statistics as CSV, JSON or a PDF report. Same access rules as every page. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ owner: string; repo: string }> }) {
  const { owner, repo } = await ctx.params;
  if (!NAME.test(owner) || !NAME.test(repo)) return NextResponse.json({ error: 'bad request' }, { status: 400 });
  const auth = await requireApiSession(req);
  if (!auth.ok) return NextResponse.json({ error: 'signed out' }, { status: 401 });
  try {
    await requireRepo(auth.gh, owner, repo);
    const h = await loadRepoHistory(auth.gh, owner, repo, auth.cfg.dataBranch);
    const rows = h.stats.map((s) => statsRow(s, h.health.get(s.idHash)));
    const name = `flakeprint-${owner}-${repo}-${new Date().toISOString().slice(0, 10)}`;
    const format = req.nextUrl.searchParams.get('format');
    if (format === 'pdf') {
      const pdf = repoReportPdf({ repo: `${owner}/${repo}`, overview: h.overview, stats: h.stats, health: (s) => h.health.get(s.idHash) ?? 'healthy', detector: DETECTOR_VERSION, link: `${req.nextUrl.origin}/repos/${owner}/${repo}` });
      return auth.persist(new NextResponse(Buffer.from(pdf), { headers: { 'content-type': 'application/pdf', 'content-disposition': `attachment; filename="${name}.pdf"`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } }));
    }
    if (format === 'csv') {
      return auth.persist(new NextResponse(toCsv(rows), { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${name}.csv"`, 'cache-control': 'no-store' } }));
    }
    return auth.persist(NextResponse.json({ repo: `${owner}/${repo}`, generatedAt: new Date().toISOString(), overview: h.overview, tests: rows }, { headers: { 'content-disposition': `attachment; filename="${name}.json"`, 'cache-control': 'no-store' } }));
  } catch (e) {
    if (e instanceof NotAccessible) return auth.persist(NextResponse.json({ error: 'not found' }, { status: 404 }));
    if (e instanceof GitHubError) return auth.persist(NextResponse.json({ error: e.message }, { status: e.status === 404 ? 404 : 502 }));
    throw e;
  }
}
