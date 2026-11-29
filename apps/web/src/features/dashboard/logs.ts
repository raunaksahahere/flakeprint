import 'server-only';
import type { GitHubClient, WorkflowRun } from '@/lib/github';
import { loadRepoHistory } from '@/features/history/load';
import type { RepoHistory } from '@/features/history/load';
import { recentFindings, shortName } from './summary';

export interface LogRow {
  id: string;
  /** ISO time of the event. */
  time: string;
  kind: 'RUN' | 'STRESS' | 'JOB' | 'CHECK';
  status: string;
  tone: 'lime' | 'rose' | 'muted';
  msg: string;
  detail: string;
  href?: string;
}

export interface LogsView {
  rows: LogRow[];
  /** A workflow run is queued or in progress: the client polls faster. */
  live: boolean;
}

const sha7 = (s: string) => s.slice(0, 7);

function runStatus(r: { status: string | null; conclusion: string | null }): { status: string; tone: LogRow['tone'] } {
  if (r.status !== 'completed') return { status: (r.status ?? 'queued').replace(/_/g, ' ').toUpperCase(), tone: 'lime' };
  if (r.conclusion === 'success') return { status: 'PASS', tone: 'lime' };
  if (r.conclusion === 'failure' || r.conclusion === 'timed_out') return { status: 'FAIL', tone: 'rose' };
  return { status: (r.conclusion ?? 'done').replace(/_/g, ' ').toUpperCase(), tone: 'muted' };
}

const isStress = (r: WorkflowRun) => /stress/i.test(`${r.path ?? ''} ${r.name ?? ''}`);

/**
 * Activity of one repository, newest first: GitHub Actions runs (stress-workflow runs marked
 * STRESS), the jobs and current step of runs still in progress, and what Flakeprint recorded
 * (each attempt's test counts and same-commit flips).
 */
export async function buildLogs(gh: GitHubClient, owner: string, repo: string, branch: string, history?: RepoHistory): Promise<LogsView> {
  const base = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const [runs, h] = await Promise.all([gh.listRuns(owner, repo, 12), history ?? loadRepoHistory(gh, owner, repo, branch)]);
  const rows: LogRow[] = [];

  for (const r of runs) {
    const st = runStatus(r);
    rows.push({
      id: `run-${r.id}-${r.run_attempt}`,
      time: r.updated_at,
      kind: isStress(r) ? 'STRESS' : 'RUN',
      ...st,
      msg: `${r.name ?? 'workflow'} #${r.run_number}${r.run_attempt > 1 ? ` · attempt ${r.run_attempt}` : ''}`,
      detail: [r.display_title, r.head_branch, sha7(r.head_sha), r.event].filter(Boolean).join(' · '),
      href: `${base}/runs/${r.id}?attempt=${r.run_attempt}`,
    });
  }

  const running = runs.filter((r) => r.status !== 'completed').slice(0, 3);
  const jobs = await Promise.all(running.map(async (r) => ({ r, jobs: await gh.listJobsForAttempt(owner, repo, String(r.id), r.run_attempt).catch(() => []) })));
  for (const { r, jobs: list } of jobs) {
    for (const j of list) {
      const steps = j.steps ?? [];
      const current = steps.find((s) => s.status !== 'completed') ?? steps[steps.length - 1];
      const done = steps.filter((s) => s.status === 'completed').length;
      rows.push({
        id: `job-${j.id}`,
        time: j.completed_at ?? j.started_at ?? r.updated_at,
        kind: 'JOB',
        ...runStatus(j),
        msg: `${j.name}${current ? ` · ${current.name}` : ''}`,
        detail: `${r.name ?? 'workflow'} #${r.run_number} · step ${Math.min(done + (j.status === 'completed' ? 0 : 1), steps.length)}/${steps.length}${j.runner_name ? ` · ${j.runner_name}` : ''}`,
        href: `${base}/runs/${r.id}?attempt=${r.run_attempt}`,
      });
    }
  }

  for (const a of h.overview.recent) {
    const failed = a.counts.failed + a.counts.error;
    rows.push({
      id: `check-${a.runId}-${a.runAttempt}-${a.job}-${a.recordedAt}`,
      time: a.recordedAt,
      kind: 'CHECK',
      status: failed ? 'FAIL' : 'PASS',
      tone: failed ? 'rose' : 'lime',
      msg: `${a.job} · ${a.counts.passed}/${a.counts.total} passing`,
      detail: `run ${a.runId} #${a.runAttempt} · ${sha7(a.sha)} · test step ${a.testOutcome}`,
      href: `${base}/runs/${a.runId}?attempt=${a.runAttempt}`,
    });
  }

  if (h.exists) {
    for (const f of recentFindings(h, `${owner}/${repo}`, 5).filter((x) => x.state === 'confirmed-flaky' || x.state === 'broken')) {
      rows.push({
        id: `finding-${f.idHash}-${f.settingsKey}`,
        time: f.recordedAt,
        kind: 'CHECK',
        status: f.state === 'broken' ? 'BROKEN' : 'FLAKY',
        tone: f.state === 'broken' ? 'rose' : 'lime',
        msg: `${shortName(f)} · ${f.pattern}`,
        detail: `${f.state === 'broken' ? 'Fails on every execution' : 'Same-commit flip caught'} on ${sha7(f.sha)}${f.fingerprint ? ` · ${f.fingerprint.slice(0, 10)}` : ''}`,
        href: `${base}/tests/${f.idHash}`,
      });
    }
  }

  rows.sort((a, b) => (a.time < b.time ? 1 : a.time > b.time ? -1 : 0));
  return { rows: rows.slice(0, 40), live: runs.some((r) => r.status !== 'completed') };
}
