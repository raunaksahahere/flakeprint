import { notFound } from 'next/navigation';
import type { RateBucket } from '@flakeprint/core';
import { Panel, Table } from '@/components/ui';
import { ProposeFix } from '@/features/actions/sections';
import { CopyButton } from '@/features/history/CopyButton';
import { RepoNav } from '@/features/history/RepoNav';
import { Sparkline, Timeline } from '@/features/history/charts';
import { loadRepoHistory } from '@/features/history/load';
import { loadOwners } from '@/features/history/owners';
import { repoPage } from '@/features/history/repoPage';
import { Insights } from '@/features/history/Insights';

export const dynamic = 'force-dynamic';

const pct = (x: number) => `${(x * 100).toFixed(x < 0.1 ? 1 : 0)}%`;

function BucketTable({ title, rows }: { title: string; rows: Record<string, RateBucket> }) {
  const entries = Object.entries(rows).sort((a, b) => b[1].executions - a[1].executions);
  if (!entries.length) return null;
  return (
    <div>
      <h3>{title}</h3>
      <Table label={title} head={['Value', 'Runs', 'Failures', 'Rate']}>
        {entries.slice(0, 12).map(([k, b]) => (
          <tr key={k}>
            <td>
              <code>{k}</code>
            </td>
            <td>{b.executions}</td>
            <td>{b.failures}</td>
            <td>{pct(b.rate)}</td>
          </tr>
        ))}
      </Table>
    </div>
  );
}

export default async function TestPage({ params }: { params: Promise<{ owner: string; repo: string; idHash: string }> }) {
  const p = await params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(p.idHash)) notFound();
  const { owner, repo, gh, cfg, base } = await repoPage(Promise.resolve(p), `/tests/${p.idHash}`);
  const [h, owners] = await Promise.all([loadRepoHistory(gh, owner, repo, cfg.dataBranch), loadOwners(gh, owner, repo)]);
  const s = h.stats.find((x) => x.idHash === p.idHash);
  if (!s) notFound();
  const health = h.health.get(s.idHash) ?? 'healthy';
  const own = owners(s.file);
  const fails = s.timeline.filter((e) => e.failed);
  // Most recent same-commit flip, for the comparison link.
  const flip = [...fails].reverse().map((f) => ({ f, ok: s.timeline.find((e) => !e.failed && e.sha === f.sha && e.settingsKey === f.settingsKey) })).find((x) => x.ok);
  const commits = [...new Map(s.timeline.map((e) => [`${e.sha}|${e.settingsKey}`, e])).values()].slice(-30).reverse();
  return (
    <main id="main" className="center-canvas product-page">
      <RepoNav owner={owner} repo={repo} current="All tests" />
      <h1>{s.name}</h1>
      <Table label="test identity" head={['Field', 'Value']}>
        <tr>
          <td>Stable ID</td>
          <td>
            <code>{s.testId}</code> <CopyButton text={s.testId} />
          </td>
        </tr>
        <tr>
          <td>ID hash</td>
          <td>
            <code>{s.idHash}</code> <CopyButton text={s.idHash} />
          </td>
        </tr>
        <tr>
          <td>File</td>
          <td>
            <code>{s.file || '—'}</code>
          </td>
        </tr>
        <tr>
          <td>Owner (CODEOWNERS)</td>
          <td>{own.length ? own.join(', ') : 'none found'}</td>
        </tr>
        <tr>
          <td>State</td>
          <td>
            <b>{health}</b>
            {s.changePoint ? ` · ${s.changePoint.kind} at ${s.changePoint.at.recordedAt.slice(0, 10)} (${pct(s.changePoint.rateBefore)} → ${pct(s.changePoint.rateAfter)})` : ''}
          </td>
        </tr>
        <tr>
          <td>Flake rate</td>
          <td>
            {s.flakeRate.shown ? (
              <>
                <b>{pct(s.flakeRate.mean)}</b> ({Math.round(s.flakeRate.level * 100)}% credible interval {pct(s.flakeRate.lower)}–{pct(s.flakeRate.upper)}).{' '}
              </>
            ) : null}
            {s.flakeRate.explanation}
          </td>
        </tr>
        <tr>
          <td>Failure rate 7 / 30 / 90 days</td>
          <td>
            {pct(s.windows.d7.rate)} of {s.windows.d7.executions} · {pct(s.windows.d30.rate)} of {s.windows.d30.executions} · {pct(s.windows.d90.rate)} of {s.windows.d90.executions}
          </td>
        </tr>
        <tr>
          <td>First / last failure · last pass</td>
          <td>
            {s.firstFailure ? <a href={s.firstFailure.links.attempt}>{s.firstFailure.recordedAt.slice(0, 10)}</a> : '—'} / {s.lastFailure ? <a href={s.lastFailure.links.attempt}>{s.lastFailure.recordedAt.slice(0, 10)}</a> : '—'} ·{' '}
            {s.lastPass ? <a href={s.lastPass.links.attempt}>{s.lastPass.recordedAt.slice(0, 10)}</a> : '—'}
            {s.recoveries.length ? ` · recovered ${s.recoveries.length} time(s)` : ''}
          </td>
        </tr>
        <tr>
          <td>CI impact</td>
          <td>
            {s.impact.blockedAttempts} blocked attempt(s), {s.impact.blockedPrs} pull request(s), {s.impact.ciMinutesLost} CI minutes re-run · severity {s.impact.severity}
          </td>
        </tr>
      </Table>

      <Insights h={h} stats={s} owners={own} base={base} />
      {health === 'flaky' ? (
        <>
          <h2>Propose a fix</h2>
          <ProposeFix gh={gh} owner={owner} repo={repo} idHash={s.idHash} name={s.name} file={s.file ?? ''} />
        </>
      ) : null}

      <h2>Run timeline</h2>
      <p>
        <Timeline label={`last ${Math.min(120, s.timeline.length)} executions, failures filled`} items={s.timeline.map((e) => ({ failed: e.failed, title: `${e.recordedAt.slice(0, 16)} ${e.outcome} run ${e.runId} #${e.runAttempt} ${e.sha.slice(0, 7)}`, href: e.links.job ?? e.links.attempt }))} />
      </p>
      {flip ? (
        <p>
          <a href={`${base}/compare?test=${s.idHash}&fail=${flip.f.runId}-${flip.f.runAttempt}-${flip.f.jobKey}&pass=${flip.ok!.runId}-${flip.ok!.runAttempt}-${flip.ok!.jobKey}`}>Compare the latest failed and passed attempt on the same commit →</a>
        </p>
      ) : null}

      <h2>Duration</h2>
      <p>
        <Sparkline label="duration per execution (ms), failures marked" values={s.duration.series.map((d) => d.durationMs)} marks={s.duration.series.map((d) => d.failed)} width={480} height={60} /> mean {s.duration.meanMs} ms · p95 {s.duration.p95Ms} ms · max {s.duration.maxMs} ms · trend {s.duration.trendPct > 0 ? '+' : ''}
        {s.duration.trendPct}% · {s.duration.timeouts} timeout(s)
      </p>

      <h2>Error fingerprints</h2>
      {s.fingerprints.length ? (
        <Table label="fingerprints" head={['Fingerprint', 'Count', 'Last seen', 'Sample']}>
          {s.fingerprints.map((f) => (
            <tr key={f.fingerprint}>
              <td>
                <code>{f.fingerprint}</code> <CopyButton text={f.fingerprint} />
              </td>
              <td>{f.count}</td>
              <td>{f.lastSeen.slice(0, 10)}</td>
              <td>
                <small>{f.sample ?? ''}</small>
              </td>
            </tr>
          ))}
        </Table>
      ) : (
        <Panel>No failures recorded.</Panel>
      )}

      <h2>Commit history</h2>
      <Table label="commits" head={['Commit', 'Branch', 'Settings', 'Outcomes', 'When']}>
        {commits.map((c) => {
          const g = s.timeline.filter((e) => e.sha === c.sha && e.settingsKey === c.settingsKey);
          return (
            <tr key={`${c.sha}-${c.settingsKey}`}>
              <td>
                <code>{c.sha.slice(0, 7)}</code>
              </td>
              <td>{c.branch}</td>
              <td>
                <code>{c.settingsKey}</code>
              </td>
              <td>
                {g.map((e, i) => (
                  <a key={i} href={e.links.job ?? e.links.attempt} title={`run ${e.runId} #${e.runAttempt}`}>
                    {e.failed ? 'FAIL' : 'PASS'}{' '}
                  </a>
                ))}
              </td>
              <td>{c.recordedAt.slice(0, 10)}</td>
            </tr>
          );
        })}
      </Table>

      <h2>Environment history</h2>
      <div className="grid2">
        <BucketTable title="Branch" rows={s.breakdown.branch} />
        <BucketTable title="OS" rows={s.breakdown.os} />
        <BucketTable title="Matrix" rows={s.breakdown.matrix} />
        <BucketTable title="Runner image" rows={s.breakdown.runner} />
        <BucketTable title="Dependencies (lockfile hash)" rows={s.breakdown.deps} />
      </div>
    </main>
  );
}
