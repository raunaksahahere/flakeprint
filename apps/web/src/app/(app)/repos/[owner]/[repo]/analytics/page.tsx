import { beforeAfter, compareBy, filterShards, flakeDebt, periodSeries } from '@flakeprint/core';
import type { Period } from '@flakeprint/core';
import { Table } from '@/components/ui';
import { RepoNav } from '@/features/history/RepoNav';
import { Bars } from '@/features/history/charts';
import { loadRepoHistory } from '@/features/history/load';
import { loadOwners } from '@/features/history/owners';
import { repoPage } from '@/features/history/repoPage';

export const dynamic = 'force-dynamic';

const pct = (x: number) => `${(x * 100).toFixed(2)}%`;

export default async function AnalyticsPage({ params, searchParams }: { params: Promise<{ owner: string; repo: string }>; searchParams: Promise<{ period?: string; branch?: string; split?: string; cost?: string }> }) {
  const { owner, repo, gh, cfg, base } = await repoPage(params, '/analytics');
  const sp = await searchParams;
  const period: Period = sp.period === 'day' || sp.period === 'month' ? sp.period : 'week';
  const branch = /^[\w./-]{1,200}$/.test(sp.branch ?? '') ? sp.branch : undefined;
  const split = /^\d{4}-\d{2}-\d{2}$/.test(sp.split ?? '') ? `${sp.split}T00:00:00.000Z` : undefined;
  const cost = Number(sp.cost);
  const [h, owners] = await Promise.all([loadRepoHistory(gh, owner, repo, cfg.dataBranch), loadOwners(gh, owner, repo)]);
  const shards = filterShards(h.shards, branch ? { branch } : {});
  const series = periodSeries(shards, period);
  const branches = compareBy(h.shards, 'branch');
  const settings = compareBy(shards, 'settings');
  const os = compareBy(shards, 'os');
  const debt = flakeDebt(h.stats, (s) => h.health.get(s.idHash) ?? 'healthy', { owners, ...(Number.isFinite(cost) && cost > 0 && cost < 10 ? { costPerMinuteUsd: cost } : {}) });
  const ba = split ? beforeAfter(shards, split) : undefined;
  return (
    <main id="main" className="center-canvas product-page">
      <RepoNav owner={owner} repo={repo} current="Analytics" />
      <h1>Analytics</h1>
      <form method="get" className="filters">
        <label>
          Period{' '}
          <select name="period" defaultValue={period}>
            <option value="day">daily</option>
            <option value="week">weekly</option>
            <option value="month">monthly</option>
          </select>
        </label>{' '}
        <label>
          Branch{' '}
          <select name="branch" defaultValue={branch ?? ''}>
            <option value="">all</option>
            {branches.map((b) => (
              <option key={b.key} value={b.key}>
                {b.key}
              </option>
            ))}
          </select>
        </label>{' '}
        <label>
          Before/after date <input type="date" name="split" defaultValue={sp.split ?? ''} />
        </label>{' '}
        <label>
          $/CI minute <input name="cost" size={6} defaultValue={String(debt.costPerMinuteUsd)} inputMode="decimal" />
        </label>{' '}
        <button type="submit">Apply</button>
      </form>

      <h2>Flaky failures per {period}</h2>
      <Bars label={`flaky failures per ${period}`} rows={series.slice(-26).map((r) => ({ key: r.period, value: r.flakyFailures }))} />
      <Table label="time series" head={['Period', 'Attempts', 'Executions', 'Failures', 'Flaky failures', 'Flaky tests', 'CI minutes lost', 'Test minutes']}>
        {series.map((r) => (
          <tr key={r.period}>
            <td>{r.period}</td>
            <td>{r.attempts}</td>
            <td>{r.executions}</td>
            <td>{r.failures}</td>
            <td>{r.flakyFailures}</td>
            <td>{r.flakyTests}</td>
            <td>{r.ciMinutesLost}</td>
            <td>{r.testMinutes}</td>
          </tr>
        ))}
      </Table>

      {ba ? (
        <>
          <h2>Before / after {sp.split}</h2>
          <Table label="before after" head={['', 'Attempts', 'Executions', 'Failure rate', 'Flaky failure rate']}>
            {(['before', 'after'] as const).map((k) => (
              <tr key={k}>
                <td>{k}</td>
                <td>{ba[k].attempts}</td>
                <td>{ba[k].executions}</td>
                <td>{pct(ba[k].failureRate)}</td>
                <td>{pct(ba[k].flakyRate)}</td>
              </tr>
            ))}
          </Table>
        </>
      ) : null}

      <h2>Flake debt</h2>
      <p>
        {debt.totalTests} unresolved flaky test(s), {debt.totalCiMinutes} CI minutes re-run, about ${debt.totalCostUsd} at ${debt.costPerMinuteUsd}/minute.
      </p>
      <Table label="flake debt by owner" head={['Owner', 'Flaky tests', 'CI minutes', 'Oldest (days)']}>
        {debt.byOwner.map((o) => (
          <tr key={o.owner}>
            <td>{o.owner}</td>
            <td>{o.tests}</td>
            <td>{o.ciMinutesLost}</td>
            <td>{o.oldestDays}</td>
          </tr>
        ))}
      </Table>
      <Table label="flake debt items" head={['Test', 'Age (days)', 'Flake rate', 'CI minutes', 'Cost']}>
        {debt.items.slice(0, 25).map((i) => (
          <tr key={i.idHash}>
            <td>
              <a href={`${base}/tests/${i.idHash}`}>{i.name}</a>
            </td>
            <td>{i.ageDays}</td>
            <td>{pct(i.flakeRate)}</td>
            <td>{i.ciMinutesLost}</td>
            <td>${i.costUsd}</td>
          </tr>
        ))}
      </Table>

      {[
        ['Branches', branches],
        ['Suites and environments (settings keys)', settings],
        ['OS / architecture', os],
      ].map(([title, rows]) => (
        <section key={title as string}>
          <h2>{title as string}</h2>
          <Table label={title as string} head={['Group', 'Attempts', 'Executions', 'Failure rate', 'Flaky failure rate']}>
            {(rows as typeof branches).map((r) => (
              <tr key={r.key}>
                <td>
                  <code>{r.key}</code>
                </td>
                <td>{r.attempts}</td>
                <td>{r.executions}</td>
                <td>{pct(r.failureRate)}</td>
                <td>{pct(r.flakyRate)}</td>
              </tr>
            ))}
          </Table>
        </section>
      ))}
    </main>
  );
}
