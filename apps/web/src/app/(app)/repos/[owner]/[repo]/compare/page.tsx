import { notFound } from 'next/navigation';
import { compareExecutions, lineDiff } from '@flakeprint/core';
import { Panel, Table } from '@/components/ui';
import { CopyButton } from '@/features/history/CopyButton';
import { RepoNav } from '@/features/history/RepoNav';
import { loadRepoHistory } from '@/features/history/load';
import { repoPage } from '@/features/history/repoPage';

export const dynamic = 'force-dynamic';

function key(v: string | undefined) {
  const m = /^(\d{1,20})-(\d{1,4})-(j_[0-9a-f]{4,32})$/.exec(v ?? '');
  return m ? { runId: m[1]!, runAttempt: Number(m[2]), jobKey: m[3]! } : undefined;
}

export default async function ComparePage({ params, searchParams }: { params: Promise<{ owner: string; repo: string }>; searchParams: Promise<{ test?: string; fail?: string; pass?: string }> }) {
  const { owner, repo, gh, cfg, base } = await repoPage(params, '/compare');
  const sp = await searchParams;
  const fail = key(sp.fail);
  const pass = key(sp.pass);
  if (!fail || !pass || !/^[A-Za-z0-9_-]{1,64}$/.test(sp.test ?? '')) notFound();
  const h = await loadRepoHistory(gh, owner, repo, cfg.dataBranch);
  const s = h.stats.find((x) => x.idHash === sp.test);
  if (!s) notFound();
  const c = compareExecutions(h.shards, s.testId, fail, pass);
  if (!c) notFound();
  const passedMsg = c.test.passed.message ?? '';
  const diff = lineDiff(`${c.failedMessage ?? ''}\n${c.failedDetails ?? ''}`.trim(), passedMsg);
  return (
    <main id="main" className="center-canvas product-page">
      <RepoNav owner={owner} repo={repo} current="All tests" />
      <h1>
        Compare: <a href={`${base}/tests/${s.idHash}`}>{s.name}</a>
      </h1>
      {!c.sameCommit || !c.sameSettings ? <Panel role="alert">These attempts are not on the same commit and settings, so they are not flakiness evidence.</Panel> : null}
      <div className="grid2">
        {(['failed', 'passed'] as const).map((side) => {
          const e = c.test[side];
          return (
            <div key={side}>
              <h2>{side === 'failed' ? 'Failed attempt' : 'Passed attempt'}</h2>
              <Table label={side} head={['Field', 'Value']}>
                <tr>
                  <td>Run</td>
                  <td>
                    <a href={e.links.job ?? e.links.attempt}>
                      {e.runId} #{e.runAttempt}
                    </a>
                  </td>
                </tr>
                <tr>
                  <td>Outcome</td>
                  <td>{e.outcome}</td>
                </tr>
                <tr>
                  <td>Duration</td>
                  <td>{e.durationMs} ms</td>
                </tr>
                <tr>
                  <td>Fingerprint</td>
                  <td>{e.fingerprint ? <><code>{e.fingerprint}</code> <CopyButton text={e.fingerprint} /></> : '—'}</td>
                </tr>
                <tr>
                  <td>Recorded</td>
                  <td>{e.recordedAt}</td>
                </tr>
              </Table>
            </div>
          );
        })}
      </div>
      <h2>Differences between the two attempts</h2>
      <p>Duration difference: {c.durationDeltaMs > 0 ? '+' : ''}{c.durationDeltaMs} ms (failed − passed).</p>
      <Table label="differences" head={['Field', 'Failed', 'Passed']}>
        {c.differences.map((d) => (
          <tr key={d.field}>
            <td>{d.field}</td>
            <td>
              <code>{d.failed}</code>
            </td>
            <td>
              <code>{d.passed}</code>
            </td>
          </tr>
        ))}
      </Table>
      {c.coFailures.length ? (
        <>
          <h2>Other tests that failed in the failed attempt</h2>
          <ul>
            {c.coFailures.map((t) => (
              <li key={t}>
                <code>{t}</code>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <h2>Error output (failed − / passed +)</h2>
      <details open>
        <summary>Stack and message diff (redacted, first lines only)</summary>
        <div className="diff" role="region" aria-label="output diff">
          {diff.map((d, i) => (
            <div key={i} className={d.op === '+' ? 'add' : d.op === '-' ? 'del' : ''}>
              {d.op} {d.line}
            </div>
          ))}
        </div>
      </details>
      <p>
        <small>Full job logs are not stored by Flakeprint. Open the job links above for the complete logs.</small>
      </p>
    </main>
  );
}
