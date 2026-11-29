import { DEFAULT_CLASSIFY_OPTIONS } from '@flakeprint/core';
import { FixPrefs, RerunTests, SetupFlakeprint, SetupTopAction, setupStatus } from '@/features/actions/sections';
import { AttemptActivity } from '@/features/dashboard/AttemptActivity';
import type { AttemptBar } from '@/features/dashboard/AttemptActivity';
import { CommitFindings } from '@/features/dashboard/CommitFindings';
import { LiveLogs } from '@/features/dashboard/LiveLogs';
import { buildLogs } from '@/features/dashboard/logs';
import { STATES, projectSummary, recentFindings, shortName } from '@/features/dashboard/summary';
import type { FindingState, FindingView } from '@/features/dashboard/summary';
import { loadRepoHistory } from '@/features/history/load';
import { repoPage } from '@/features/history/repoPage';
import { TopUtility } from '@/features/shell/TopUtility';

export const dynamic = 'force-dynamic';

const pct = (x: number) => `${Math.round(x * 100)}%`;

function StateCard({ kicker, name, big, pill, href, tone, empty }: { kicker: string; name: string; big: string; pill: string; href?: string | undefined; tone: 'dark' | 'crimson'; empty?: boolean }) {
  const cls = `metric-card ${tone === 'dark' ? 'flake-dark-card' : 'tracked-crimson-card'}${empty ? ' empty' : ''}`;
  const body = (
    <>
      <div className="card-kicker">{kicker}</div>
      <div className="card-main-row">
        <div className="card-name" title={name}>
          {name}
        </div>
        <div className="card-big-num tabular">{big}</div>
      </div>
      <div className="card-foot-pill tabular">{pill}</div>
    </>
  );
  return href ? (
    <a className={cls} href={href}>
      {body}
    </a>
  ) : (
    <div className={cls} style={{ cursor: 'default' }}>
      {body}
    </div>
  );
}

export default async function RepoOverviewPage({ params }: { params: Promise<{ owner: string; repo: string }> }) {
  const { owner, repo, gh, cfg, base } = await repoPage(params, '');
  const h = await loadRepoHistory(gh, owner, repo, cfg.dataBranch);
  // The log panel is secondary: a GitHub error there must not take the overview down.
  const logs = await buildLogs(gh, owner, repo, cfg.dataBranch, h).catch(() => ({ rows: [], live: false }));
  const o = h.overview;
  const full = `${owner}/${repo}`;
  const summary = projectSummary(owner, repo, h);
  const findings = h.exists ? recentFindings(h, full) : [];
  const stats = new Map(h.stats.map((s) => [s.idHash, s]));
  const byState = (s: FindingState) => findings.filter((f) => f.state === s);
  const flakes = [...byState('confirmed-flaky'), ...byState('suspected-flaky')];
  const testHref = (f: FindingView) => `${base}/tests/${f.idHash}`;
  const blocked = h.stats.reduce((t, s) => t + s.impact.blockedAttempts, 0);
  const recovering = byState('recovering').sort((a, b) => b.consecutivePasses - a.consecutivePasses)[0];
  const recoveryRuns = DEFAULT_CLASSIFY_OPTIONS.recoveryRuns;
  const bars: AttemptBar[] = o.recent
    .slice(0, 5)
    .reverse()
    .map((a) => ({ key: `${a.runId}-${a.runAttempt}-${a.job}-${a.recordedAt}`, runId: a.runId, runAttempt: a.runAttempt, job: a.job, sha: a.sha, passed: a.counts.passed, failed: a.counts.failed + a.counts.error, total: a.counts.total }));
  const exportBase = `/api/repos/${owner}/${repo}/export`;
  // The most recent run Flakeprint recorded: the one to re-run on the same commit.
  const lastRecorded = o.recent[0];
  const lastRun = lastRecorded ? await gh.getRun(owner, repo, lastRecorded.runId).catch(() => undefined) : undefined;
  const setup = await setupStatus(gh, owner, repo);

  return (
    <>
      <main id="main" className="center-canvas">
        <TopUtility placeholder="Search tests, settingsKey, or state..." actionNode={<SetupTopAction owner={owner} repo={repo} status={setup} />} />

        <div className="no-print" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap', marginBottom: '12px' }}>
          <a className="tab-pill pill-dark" href="/repos">
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M13 8H3M3 8L7.5 3.5M3 8L7.5 12.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span>Back to Projects</span>
          </a>

          {h.exists ? (
            <span style={{ display: 'inline-flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
              <a className="tab-pill" href={`${exportBase}?format=csv`}>
                Export CSV
              </a>
              <a className="tab-pill" href={`${exportBase}?format=json`}>
                JSON
              </a>
              <a className="tab-pill pill-lime" href={`${exportBase}?format=pdf`}>
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M8 2V10M8 10L4.5 6.5M8 10L11.5 6.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
                  <path d="M2.5 11.5V13.5H13.5V11.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span>Export PDF Report</span>
              </a>
            </span>
          ) : null}
        </div>

        <div className="greeting-row">
          <div style={{ minWidth: 0 }}>
            <h1 className="greeting-title">{repo} Overview</h1>
            <div className="greeting-sub">
              {owner}/{repo}
              {summary.suites.length ? ` · ${summary.suites.slice(0, 3).join(' / ')}` : ''} · Branch: <code>{cfg.dataBranch}</code>
            </div>
          </div>

          <div className="quick-counters">
            <div className="counter-item">
              <span className="counter-arrow">↗</span>
              <span>
                Shards<span className="counter-sup">({o.attempts})</span>
              </span>
            </div>
            <div className="counter-item">
              <span className="counter-arrow">↗</span>
              <span>
                Tests<span className="counter-sup">({o.tracked})</span>
              </span>
            </div>
          </div>
        </div>

        {!h.exists ? (
          <>
            <section className="panel-white" role="status" style={{ marginBottom: '12px' }}>
              <p>
                No <code>{cfg.dataBranch}</code> branch yet. Flakeprint has not recorded anything for this repository.
              </p>
            </section>
            <section className="panel-white product-page rerun-panel" aria-label="Setup Flakeprint">
              <h2 className="block-title" style={{ margin: '0 0 4px' }}>
                Setup Flakeprint
              </h2>
              <SetupFlakeprint gh={gh} owner={owner} repo={repo} status={setup} />
              <p className="greeting-sub" style={{ margin: '8px 0 0' }}>
                Prefer to do it by hand? <a href={`${base}/setup#by-hand`}>Copy the YAML yourself</a>.
              </p>
            </section>
          </>
        ) : (
          <>
            {lastRun ? (
              <section className="panel-white product-page rerun-panel no-print" aria-label="Re-run tests">
                <div className="rerun-panel-row">
                  <div className="rerun-panel-main">
                    <h2 className="block-title" style={{ margin: '0 0 4px' }}>
                      Re-run tests
                    </h2>
                    <p className="greeting-sub" style={{ margin: '0 0 6px' }}>
                      Latest recorded run:{' '}
                      <a href={`${base}/runs/${lastRun.id}`}>
                        {lastRun.name ?? 'workflow'} #{lastRun.run_number}
                      </a>{' '}
                      · attempt {lastRun.run_attempt} · commit <code>{lastRun.head_sha.slice(0, 7)}</code> · {lastRun.status === 'completed' ? (lastRun.conclusion ?? 'completed') : (lastRun.status ?? 'queued')}. Other runs can be re-run from <a href={`${base}/runs`}>Workflow Runs</a>.
                    </p>
                    <RerunTests gh={gh} owner={owner} repo={repo} run={lastRun} />
                  </div>
                  <div className="rerun-panel-prefs">
                    <FixPrefs />
                  </div>
                </div>
              </section>
            ) : null}

            <h2 className="block-title">
              Same-Commit Flakes<span className="block-sup">({flakes.length})</span>
            </h2>
            <div className="cards-3">
              {flakes.length === 0 ? <StateCard tone="dark" kicker="Confirmed flaky" name="None in recent commits" big="0" pill="No same-commit flip" empty /> : null}
              {flakes.slice(0, 2).map((f) => {
                const rate = stats.get(f.idHash)?.flakeRate;
                return <StateCard key={`${f.idHash}|${f.settingsKey}`} tone="dark" kicker={`${f.label} · ${f.sha.slice(0, 7)}`} name={shortName(f)} big={rate?.shown ? pct(rate.mean) : `${f.failures}×`} pill={f.pattern} href={testHref(f)} />;
              })}
              <StateCard tone="dark" kicker="Retry overhead · All history" name="CI time wasted" big={`${o.ciMinutesLost} min`} pill={`Across ${blocked} blocked attempt${blocked === 1 ? '' : 's'}`} href={`${base}/analytics`} />
            </div>

            <h2 className="block-title">
              Tracked States<span className="block-sup">(3)</span>
            </h2>
            <div className="cards-3">
              {(
                [
                  ['new-failure', 'Needs re-run', (f: FindingView) => `${f.failures}×`],
                  ['broken', `broken-min-runs: ${DEFAULT_CLASSIFY_OPTIONS.brokenMinRuns}`, (f: FindingView) => `${f.failures}×`],
                  ['recovering', `recovery-runs: ${recoveryRuns}`, (f: FindingView) => `${f.consecutivePasses}/${recoveryRuns}`],
                ] as const
              ).map(([state, pill, big]) => {
                const list = byState(state);
                const f = state === 'recovering' ? recovering : list[0];
                const label = STATES.find((s) => s.id === state)!.label;
                return f ? (
                  <StateCard key={state} tone="crimson" kicker={list.length > 1 ? `${label} · ${list.length} tests` : label} name={shortName(f)} big={big(f)} pill={pill} href={testHref(f)} />
                ) : (
                  <StateCard key={state} tone="crimson" kicker={label} name="None" big="0" pill={pill} empty />
                );
              })}
            </div>

            <CommitFindings findings={findings} states={STATES.map(({ id, label }) => ({ id, label }))} base={base} />

            <h2 className="block-title" style={{ marginTop: '24px' }}>
              Summary
            </h2>
            <section className="panel-white">
              <table className="ev-table" aria-label="overview">
                <thead>
                  <tr>
                    {['Tracked', 'Healthy', 'Flaky', 'Broken', 'New (7 days)', 'Recovered', 'Critical', 'CI minutes lost'].map((x) => (
                      <th key={x}>{x}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr className="tabular">
                    <td>{o.tracked}</td>
                    <td>{o.healthy}</td>
                    <td>
                      <a href={`${base}/tests?state=flaky`}>{o.flaky}</a>
                    </td>
                    <td>
                      <a href={`${base}/tests?state=broken`}>{o.broken}</a>
                    </td>
                    <td>{o.newlyDetected}</td>
                    <td>{o.recovered}</td>
                    <td title="flake rate lower bound ≥ 10%">{o.critical}</td>
                    <td>{o.ciMinutesLost}</td>
                  </tr>
                </tbody>
              </table>
              <p className="greeting-sub" style={{ marginBottom: 0 }}>
                {o.executions} test executions in {o.attempts} recorded job attempt(s) on {o.commits} commit(s)
                {o.firstRecordedAt ? `, ${o.firstRecordedAt.slice(0, 10)} → ${o.lastRecordedAt!.slice(0, 10)}` : ''}. Findings above cover the {Math.min(10, o.commits)} most recent commits.
              </p>
            </section>
            {h.truncated ? (
              <section className="panel-white panel-alert" role="alert">
                The data branch is very large and part of it could not be listed. Run the compaction workflow.
              </section>
            ) : null}
            {h.unreadable.length ? (
              <section className="panel-white panel-alert" role="alert">
                {h.unreadable.length} history file(s) could not be read and were skipped.
              </section>
            ) : null}

            <h2 className="block-title" style={{ marginTop: '24px' }}>
              Top time-wasting tests
            </h2>
            <section className="panel-white">
              {o.topTimeWasters.length ? (
                <table className="ev-table" aria-label="top time wasters">
                  <thead>
                    <tr>
                      <th>Test</th>
                      <th>Blocked attempts</th>
                      <th>CI minutes lost</th>
                    </tr>
                  </thead>
                  <tbody>
                    {o.topTimeWasters.map((t) => (
                      <tr key={t.idHash} data-search={t.name}>
                        <td>
                          <a href={`${base}/tests/${t.idHash}`}>{t.name}</a>
                        </td>
                        <td className="tabular">{t.blockedAttempts}</td>
                        <td className="tabular">{t.ciMinutesLost}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p style={{ margin: 0 }}>No attempt has failed only because of a flaky test yet.</p>
              )}
            </section>

            {h.renames.length ? (
              <details className="panel-white" style={{ marginTop: '12px' }}>
                <summary>{h.renames.length} renamed or moved test(s) followed</summary>
                <ul>
                  {h.renames.map((r) => (
                    <li key={r.from}>
                      <code>{r.from}</code> → <code>{r.to}</code> ({r.reason})
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}

            <h2 className="block-title" style={{ marginTop: '24px' }}>
              Recent activity
            </h2>
            <section className="panel-white">
              <table className="ev-table" aria-label="recent attempts">
                <thead>
                  <tr>
                    {['Recorded', 'Run', 'Job', 'Commit', 'Test step', 'Tests'].map((x) => (
                      <th key={x}>{x}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {o.recent.map((a) => (
                    <tr key={`${a.runId}-${a.runAttempt}-${a.job}-${a.recordedAt}`}>
                      <td className="tabular">{a.recordedAt.replace('T', ' ').slice(0, 16)}</td>
                      <td>
                        <a href={`${base}/runs/${a.runId}?attempt=${a.runAttempt}`}>
                          {a.runId} #{a.runAttempt}
                        </a>
                      </td>
                      <td>{a.job}</td>
                      <td>
                        <code>{a.sha.slice(0, 7)}</code>
                      </td>
                      <td>{a.testOutcome}</td>
                      <td className="tabular">
                        {a.counts.passed}/{a.counts.total} passed
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </>
        )}
      </main>

      <aside className="right-rail">
        {h.exists ? (
          <>
            <div className="stat-card lime" tabIndex={0}>
              <div className="stat-card-top">
                <div className="stat-left">
                  <svg width="46" height="30" viewBox="0 0 46 30" fill="none" aria-hidden="true">
                    <path d="M2 22L9 8L17 20L25 10L33 24L43 6" stroke="#161a1d" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  <div>
                    <div className="stat-label">Healthy rate</div>
                    <div className="stat-sub tabular">
                      {summary.healthyRate !== undefined ? `${Math.round(summary.healthyRate)}%` : '—'} ({o.healthy}/{o.tracked})
                    </div>
                  </div>
                </div>
              </div>
              <div className="stat-expand">
                <div className="stat-big-value tabular">{summary.healthyRate !== undefined ? `${summary.healthyRate}%` : '—'}</div>
                <div className="stat-detail-note">
                  {o.healthy} healthy tests · {o.tracked - o.healthy} flagged in history
                </div>
              </div>
            </div>

            <div className="stat-card pink" tabIndex={0}>
              <div className="stat-card-top">
                <div className="stat-left">
                  <svg width="46" height="46" viewBox="0 0 46 46" fill="none" aria-hidden="true">
                    <circle cx="23" cy="23" r="17" stroke="rgba(255,255,255,0.16)" strokeWidth="6" strokeDasharray="3 3" />
                    <circle cx="23" cy="23" r="17" stroke="#ffffff" strokeWidth="6" strokeDasharray={`${Math.round(((recovering?.consecutivePasses ?? 0) / recoveryRuns) * 107)} 107`} strokeLinecap="butt" transform="rotate(-90 23 23)" />
                  </svg>
                  <div>
                    <div className="stat-label">Recovery streak</div>
                    <div className="stat-sub tabular">{recovering ? `${pct(recovering.consecutivePasses / recoveryRuns)} (${recovering.consecutivePasses}/${recoveryRuns} runs)` : 'No test recovering'}</div>
                  </div>
                </div>
              </div>
              <div className="stat-expand">
                <div className="stat-big-value tabular">{recovering ? `${recovering.consecutivePasses} / ${recoveryRuns} runs` : '—'}</div>
                <div className="stat-detail-note">{recovering ? `${shortName(recovering)}: ${recoveryRuns - recovering.consecutivePasses} more consecutive passes needed for healthy` : 'Tests that pass again after a failure show up here until they have enough passes.'}</div>
              </div>
            </div>

            <AttemptActivity bars={bars} />
          </>
        ) : null}

        <LiveLogs owner={owner} repo={repo} branch={cfg.dataBranch} initial={logs} />
      </aside>
    </>
  );
}
