'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Badge, Panel } from '@/components/ui';
import { FindingCard } from './FindingCard';
import { FingerprintTable } from './FingerprintTable';
import { InputsTable } from './InputsTable';
import { JobList } from './JobList';
import { ReportSummary } from './ReportSummary';
import { statusText } from './format';
import type { LiveRunView } from './runview';

const POLL_MS = 4000;

/** Polls the live API while the run is in progress and renders progress, then the report. */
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

  if (!view) return error ? <p role="alert">Error: {error}</p> : <p>Loading run…</p>;
  const { run, flakeprint: fp } = view;
  const attempts = Array.from({ length: view.latestAttempt }, (_, i) => i + 1);

  return (
    <div>
      <h1>
        {run.name ?? 'workflow'} #{run.run_number} <Badge>{statusText(run)}</Badge>
      </h1>
      <p>
        {run.display_title ? `${run.display_title} · ` : ''}commit <code>{run.head_sha.slice(0, 7)}</code>
        {run.head_branch ? ` on ${run.head_branch}` : ''} · {run.event} · <a href={run.html_url}>open on GitHub</a>
        {view.live ? ' · updating live' : ''}
      </p>
      <p>
        Attempt:{' '}
        {attempts.map((a) => (
          <span key={a}>{a === view.attempt ? <b>#{a}</b> : <a href={`?attempt=${a}`}>#{a}</a>} </span>
        ))}
      </p>
      {error ? <p role="alert">Update failed: {error} (retrying)</p> : null}

      <h2>Jobs and steps</h2>
      <JobList jobs={view.jobs} />

      <h2>Flakeprint report</h2>
      {fp.status === 'no-branch' ? <Panel>No <code>flakeprint-data</code> branch in this repository yet.</Panel> : null}
      {fp.status === 'waiting' ? <Panel>Waiting for the Flakeprint step of attempt #{view.attempt} to record its report…</Panel> : null}
      {fp.status === 'ready' && fp.report ? (
        <>
          <ReportSummary report={fp.report} />
          <h3>Findings</h3>
          {fp.report.findings.length === 0 ? <p>No flaky, broken or new failures on this commit.</p> : fp.report.findings.map((f) => <FindingCard key={`${f.testId}|${f.settingsKey}`} finding={f} />)}
          <h3>Error fingerprints</h3>
          <FingerprintTable clusters={fp.report.clusters} />
          <h3>Inputs</h3>
          <InputsTable attempts={fp.recordedAttempts} />
          <p>
            Detector {fp.report.detectorVersion}. Only executions with the same commit and test settings are compared.
            {fp.truncatedTree ? ' The history tree was truncated by GitHub; older shards may be missing.' : ''}
            {fp.unreadable.length ? ` ${fp.unreadable.length} unreadable shard(s) ignored.` : ''}
          </p>
        </>
      ) : null}
    </div>
  );
}
