'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Evidence, Finding } from '@flakeprint/core';
import type { LiveRunView } from '@/lib/runview';

const POLL_MS = 4000;

const STATE_LABEL: Record<Finding['state'], string> = {
  'confirmed-flaky': 'confirmed flaky',
  'suspected-flaky': 'suspected flaky',
  'new-failure': 'new failure',
  broken: 'broken',
  recovering: 'recovering',
};

function status(s: { status: string | null; conclusion: string | null }) {
  return s.status === 'completed' ? (s.conclusion ?? 'completed') : (s.status ?? 'unknown');
}

function duration(a?: string | null, b?: string | null) {
  if (!a) return '';
  const ms = (b ? Date.parse(b) : Date.now()) - Date.parse(a);
  if (!Number.isFinite(ms) || ms < 0) return '';
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

function outcomeIcon(o: Evidence['outcome']) {
  return o === 'passed' ? '✅' : o === 'failed' || o === 'error' ? '❌' : o === 'skipped' ? '⏭️' : '❔';
}

export default function LiveRun({ owner, repo, runId, attempt }: { owner: string; repo: string; runId: string; attempt?: number | undefined }) {
  const [view, setView] = useState<LiveRunView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    const url = `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/runs/${runId}/live${attempt ? `?attempt=${attempt}` : ''}`;
    let keepPolling = true;
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (res.status === 401) {
        window.location.href = `/?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
        return;
      }
      const body = await res.json();
      if (!res.ok) {
        setError(body.error ?? `HTTP ${res.status}`);
        keepPolling = res.status !== 404;
      } else {
        setError(null);
        setView(body as LiveRunView);
        keepPolling = (body as LiveRunView).live;
      }
    } catch (e) {
      setError((e as Error).message);
    }
    if (keepPolling) timer.current = setTimeout(load, POLL_MS);
  }, [owner, repo, runId, attempt]);

  useEffect(() => {
    void load();
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [load]);

  if (!view) return error ? <p className="error" role="alert">{error}</p> : <p className="muted pulse">Loading run…</p>;
  const { run, jobs, flakeprint: fp } = view;
  const runState = status(run);
  const attempts = Array.from({ length: view.latestAttempt }, (_, i) => i + 1);

  return (
    <div data-testid="live-run">
      <h1>
        {run.name ?? 'workflow'} #{run.run_number} <span className={`badge s-${runState}`} data-testid="run-status">{runState}</span>
      </h1>
      <p className="muted">
        {run.display_title ? `${run.display_title} · ` : ''}commit <code>{run.head_sha.slice(0, 7)}</code>
        {run.head_branch ? ` on ${run.head_branch}` : ''} · {run.event} · <a href={run.html_url}>open on GitHub</a>
        {view.live ? <span className="pulse"> · live</span> : null}
      </p>
      <p>
        Attempt:{' '}
        {attempts.map((a) => (
          <span key={a}>
            {a === view.attempt ? <b>#{a}</b> : <a href={`?attempt=${a}`}>#{a}</a>}{' '}
          </span>
        ))}
      </p>
      {error ? <p className="error" role="alert">Update failed: {error} (retrying)</p> : null}

      <h2>Jobs and steps</h2>
      <ul className="list" data-testid="jobs">
        {jobs.length === 0 ? <li className="muted">No jobs yet.</li> : null}
        {jobs.map((j) => (
          <li key={j.id} style={{ display: 'block' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <span>{j.html_url ? <a href={j.html_url}>{j.name}</a> : j.name}</span>
              <span>
                <span className="muted">{duration(j.started_at, j.completed_at)}</span>{' '}
                <span className={`badge s-${status(j)}`}>{status(j)}</span>
              </span>
            </div>
            <ol className="steps">
              {(j.steps ?? []).map((s) => (
                <li key={s.number}>
                  <span className={`badge s-${status(s)}`}>{status(s)}</span>
                  <span>{s.name}</span>
                  <span className="muted">{duration(s.started_at, s.completed_at)}</span>
                </li>
              ))}
            </ol>
          </li>
        ))}
      </ul>

      <h2>Flakeprint report</h2>
      {fp.status === 'no-branch' ? (
        <div className="panel" data-testid="fp-status">No <code>flakeprint-data</code> branch in this repository yet.</div>
      ) : fp.status === 'waiting' ? (
        <div className="panel" data-testid="fp-status">
          <span className={view.live ? 'pulse' : ''}>Waiting for the Flakeprint step of attempt #{view.attempt} to record its report…</span>
        </div>
      ) : fp.report ? (
        <Report view={view} />
      ) : null}
    </div>
  );
}

function Report({ view }: { view: LiveRunView }) {
  const fp = view.flakeprint;
  const r = fp.report!;
  return (
    <div data-testid="fp-report">
      <div className="grid">
        {(['confirmed-flaky', 'suspected-flaky', 'new-failure', 'broken', 'recovering', 'healthy'] as const).map((k) => (
          <div className="stat" key={k}>
            <b className={`s-${k}`} data-testid={`count-${k}`}>{r.counts[k]}</b>
            <span className="muted">{k === 'healthy' ? 'healthy' : STATE_LABEL[k]}</span>
          </div>
        ))}
        <div className="stat"><b>{r.counts.executions}</b><span className="muted">attempts compared</span></div>
      </div>

      <h2>Findings</h2>
      {r.findings.length === 0 ? <div className="panel">No flaky, broken or new failures on this commit.</div> : null}
      {r.findings.map((f) => (
        <details key={`${f.testId}|${f.settingsKey}`} open={f.state === 'confirmed-flaky'} data-testid="finding">
          <summary>
            <span className={`badge s-${f.state}`}>{STATE_LABEL[f.state]}</span> <b>{f.name}</b> <span className="muted mono">{f.file}</span> · <code>{f.pattern}</code>
          </summary>
          <p>{f.explanation}</p>
          <p className="muted">
            Confidence: {f.confidence} · settings <code>{f.settingsKey}</code> · fingerprint(s){' '}
            {f.fingerprints.length ? f.fingerprints.map((x) => <code key={x}>{x} </code>) : '—'}
            {f.fingerprintChanged ? <b className="s-suspected-flaky"> · fingerprint changed</b> : null}
          </p>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Outcome</th><th>Run / attempt</th><th>Relation</th><th>Commit</th><th>Fingerprint</th><th>Links</th></tr></thead>
              <tbody>
                {f.evidence.map((e) => (
                  <tr key={`${e.runId}-${e.runAttempt}-${e.jobKey}`} data-testid="evidence">
                    <td>{outcomeIcon(e.outcome)} {e.outcome}</td>
                    <td>run {e.runId} #{e.runAttempt}</td>
                    <td>{e.relation}</td>
                    <td><code>{e.sha.slice(0, 7)}</code></td>
                    <td><code>{e.fingerprint ?? '—'}</code></td>
                    <td>
                      <a href={e.links.attempt}>attempt</a>
                      {e.links.job ? <> · <a href={e.links.job}>job</a></> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {f.evidence.find((e) => e.message)?.message ? <pre>{f.evidence.find((e) => e.message)!.message}</pre> : null}
          {f.missingIn.length ? <p className="muted">Missing from report in: {f.missingIn.map((m) => `run ${m.runId} #${m.runAttempt}`).join(', ')}</p> : null}
          {f.otherSettings.length ? <p className="muted">Same commit, other settings (not compared): {f.otherSettings.map((o) => `${o.settingsKey} ${o.outcomes}`).join('; ')}</p> : null}
        </details>
      ))}

      <h2>Error fingerprints</h2>
      {r.clusters.length === 0 ? <p className="muted">No failures on this commit.</p> : (
        <div className="table-wrap">
          <table data-testid="clusters">
            <thead><tr><th>Fingerprint</th><th>Kind (heuristic)</th><th>Occurrences</th><th>Tests</th><th>Sample</th></tr></thead>
            <tbody>
              {r.clusters.map((c) => (
                <tr key={c.fingerprint}>
                  <td><code>{c.fingerprint}</code>{c.nearDuplicates.length ? <div className="muted">≈ {c.nearDuplicates.join(', ')}</div> : null}</td>
                  <td>{c.failureKind ?? '—'}</td>
                  <td>{c.occurrences}</td>
                  <td>{c.tests.length}</td>
                  <td className="mono">{c.sampleMessage ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h2>Inputs</h2>
      <div className="table-wrap">
        <table data-testid="inputs">
          <thead><tr><th>Attempt</th><th>Job</th><th>Test step</th><th>Counts</th><th>Reports</th><th>Settings</th><th>Recorded</th></tr></thead>
          <tbody>
            {fp.recordedAttempts.map((a) => (
              <tr key={`${a.runId}-${a.runAttempt}-${a.jobKey}`}>
                <td><a href={a.links.attempt}>run {a.runId} #{a.runAttempt}</a></td>
                <td>{a.links.job ? <a href={a.links.job}>{a.job}</a> : a.job}</td>
                <td><span className={`badge s-${a.testOutcome}`}>{a.testOutcome}</span></td>
                <td>{a.counts.total} total · {a.counts.passed} passed · {a.counts.failed + a.counts.error} failed · {a.counts.skipped} skipped</td>
                <td className="mono">{a.reports.join(', ') || '—'}</td>
                <td className="mono" title={JSON.stringify(a.settings)}>{a.settingsKey}</td>
                <td>{new Date(a.recordedAt).toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted">Detector {r.detectorVersion} · compared only executions with the same commit and test settings.{fp.truncatedTree ? ' History tree was truncated by GitHub; older shards may be missing.' : ''}</p>
      {fp.unreadable.length ? <p className="error">Unreadable shards ignored: {fp.unreadable.length}</p> : null}
    </div>
  );
}
