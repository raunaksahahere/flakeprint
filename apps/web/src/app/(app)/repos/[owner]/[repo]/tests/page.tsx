import { RepoNav } from '@/features/history/RepoNav';
import { TestTable } from '@/features/history/TestTable';
import type { TestRow } from '@/features/history/TestTable';
import { loadRepoHistory } from '@/features/history/load';
import { repoPage } from '@/features/history/repoPage';
import { loadOwners } from '@/features/history/owners';

export const dynamic = 'force-dynamic';

export default async function TestsPage({ params, searchParams }: { params: Promise<{ owner: string; repo: string }>; searchParams: Promise<{ state?: string; q?: string }> }) {
  const { owner, repo, gh, cfg, base } = await repoPage(params, '/tests');
  const sp = await searchParams;
  const [h, owners] = await Promise.all([loadRepoHistory(gh, owner, repo, cfg.dataBranch), loadOwners(gh, owner, repo)]);
  const rows: TestRow[] = h.stats.map((s) => ({
    idHash: s.idHash,
    name: s.name,
    file: s.file,
    health: h.health.get(s.idHash) ?? 'healthy',
    owners: owners(s.file).join(' '),
    rate: s.flakeRate.mean,
    lower: s.flakeRate.lower,
    upper: s.flakeRate.upper,
    shown: s.flakeRate.shown,
    executions: s.executions,
    failures: s.failures,
    lastFailure: s.lastFailure?.recordedAt ?? '',
    ciMinutesLost: s.impact.ciMinutesLost,
    severity: s.impact.severity,
    trendPct: s.duration.trendPct,
  }));
  const state = ['flaky', 'broken', 'recovered', 'healthy'].includes(sp.state ?? '') ? sp.state! : '';
  const current = state === 'flaky' ? 'Flaky' : state === 'broken' ? 'Broken' : 'All tests';
  return (
    <main id="main" className="center-canvas product-page">
      <RepoNav owner={owner} repo={repo} current={current} />
      <h1>{current}</h1>
      <p>Sorted by severity (flake rate × how often it runs × cost, plus blocked attempts). Click a column to sort.</p>
      <TestTable rows={rows} base={base} initialState={state} initialQuery={(sp.q ?? '').slice(0, 200)} />
    </main>
  );
}
