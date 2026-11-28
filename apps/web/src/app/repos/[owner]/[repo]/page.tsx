import { Panel, Table } from '@/components/ui';
import { RepoNav } from '@/features/history/RepoNav';
import { loadRepoHistory } from '@/features/history/load';
import { repoPage } from '@/features/history/repoPage';

export const dynamic = 'force-dynamic';

export default async function RepoOverviewPage({ params }: { params: Promise<{ owner: string; repo: string }> }) {
  const { owner, repo, gh, cfg, base } = await repoPage(params, '');
  const h = await loadRepoHistory(gh, owner, repo, cfg.dataBranch);
  const o = h.overview;
  return (
    <>
      <RepoNav owner={owner} repo={repo} current="Overview" />
      <h1>
        {owner}/{repo}
      </h1>
      {!h.exists ? (
        <Panel role="status">
          <p>
            No <code>{cfg.dataBranch}</code> branch yet. Flakeprint has not recorded anything for this repository.
          </p>
          <p>
            <a href={`${base}/setup`}>Open the setup guide</a> to generate the workflow step, then run your tests once.
          </p>
        </Panel>
      ) : (
        <>
          <Table label="overview" head={['Tracked', 'Healthy', 'Flaky', 'Broken', 'New (7 days)', 'Recovered', 'Critical', 'CI minutes lost']}>
            <tr>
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
          </Table>
          <p>
            {o.executions} test executions in {o.attempts} recorded job attempt(s) on {o.commits} commit(s)
            {o.firstRecordedAt ? `, ${o.firstRecordedAt.slice(0, 10)} → ${o.lastRecordedAt!.slice(0, 10)}` : ''}.{' '}
            <a href={`/api/repos/${owner}/${repo}/export?format=csv`}>Export CSV</a> · <a href={`/api/repos/${owner}/${repo}/export?format=json`}>JSON</a> · <a href={`/api/repos/${owner}/${repo}/export?format=pdf`}>PDF report</a>
          </p>
          {h.truncated ? <Panel role="alert">The data branch is very large and part of it could not be listed. Run the compaction workflow.</Panel> : null}
          {h.unreadable.length ? <Panel role="alert">{h.unreadable.length} history file(s) could not be read and were skipped.</Panel> : null}
          <h2>Top time-wasting tests</h2>
          {o.topTimeWasters.length ? (
            <Table label="top time wasters" head={['Test', 'Blocked attempts', 'CI minutes lost']}>
              {o.topTimeWasters.map((t) => (
                <tr key={t.idHash}>
                  <td>
                    <a href={`${base}/tests/${t.idHash}`}>{t.name}</a>
                  </td>
                  <td>{t.blockedAttempts}</td>
                  <td>{t.ciMinutesLost}</td>
                </tr>
              ))}
            </Table>
          ) : (
            <p>No attempt has failed only because of a flaky test yet.</p>
          )}
          {h.renames.length ? (
            <details>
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
          <h2>Recent activity</h2>
          <Table label="recent attempts" head={['Recorded', 'Run', 'Job', 'Commit', 'Test step', 'Tests']}>
            {o.recent.map((a) => (
              <tr key={`${a.runId}-${a.runAttempt}-${a.job}-${a.recordedAt}`}>
                <td>{a.recordedAt.replace('T', ' ').slice(0, 16)}</td>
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
                <td>
                  {a.counts.passed}/{a.counts.total} passed
                </td>
              </tr>
            ))}
          </Table>
        </>
      )}
    </>
  );
}
