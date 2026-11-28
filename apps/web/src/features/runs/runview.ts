import { analyze, decodeShard, parseShardPath } from '@flakeprint/core';
import type { AnalysisReport, AttemptRecord, AttemptShard } from '@flakeprint/core';
import type { GitHubClient, Job, WorkflowRun } from '@/lib/github';

export interface ShardRef {
  path: string;
  blob: string;
  sha: string;
  runId: string;
  runAttempt: number;
  jobKey: string;
}

export interface FlakeprintView {
  /** no-branch: data branch absent; waiting: no shard for this run attempt yet; ready: report available. */
  status: 'no-branch' | 'waiting' | 'ready';
  truncatedTree: boolean;
  /** Attempts of this run (same commit) whose shards exist. */
  recordedAttempts: Array<Pick<AttemptRecord, 'runId' | 'runAttempt' | 'jobKey' | 'job' | 'settingsKey' | 'testOutcome' | 'counts' | 'links' | 'recordedAt' | 'reports' | 'settings'>>;
  report?: AnalysisReport;
  unreadable: string[];
}

export interface LiveRunView {
  run: Pick<WorkflowRun, 'id' | 'name' | 'display_title' | 'run_number' | 'run_attempt' | 'status' | 'conclusion' | 'head_sha' | 'head_branch' | 'event' | 'html_url' | 'created_at' | 'updated_at'>;
  attempt: number;
  latestAttempt: number;
  jobs: Array<Pick<Job, 'id' | 'name' | 'status' | 'conclusion' | 'started_at' | 'completed_at' | 'html_url' | 'steps'>>;
  flakeprint: FlakeprintView;
  /** Client should keep polling while true. */
  live: boolean;
  fetchedAt: string;
}

export async function listShardRefs(gh: GitHubClient, owner: string, repo: string, branch: string): Promise<{ refs: ShardRef[]; truncated: boolean } | undefined> {
  const tree = await gh.getTree(owner, repo, branch);
  if (!tree) return undefined;
  const refs: ShardRef[] = [];
  for (const e of tree.tree) {
    if (e.type !== 'blob') continue;
    const p = parseShardPath(e.path);
    if (p) refs.push({ path: e.path, blob: e.sha, ...p });
  }
  return { refs, truncated: tree.truncated };
}

/** Read shards for `sha` (all runs/attempts) plus recent history, then run the same analyzer as the Action. */
export async function loadFlakeprint(gh: GitHubClient, owner: string, repo: string, branch: string, run: { id: number; head_sha: string }, attempt: number, historyLimit: number): Promise<FlakeprintView> {
  const listed = await listShardRefs(gh, owner, repo, branch);
  if (!listed) return { status: 'no-branch', truncatedTree: false, recordedAttempts: [], unreadable: [] };
  const sha = run.head_sha.toLowerCase();
  const same = listed.refs.filter((r) => r.sha === sha);
  const forThisAttempt = same.filter((r) => r.runId === String(run.id) && r.runAttempt === attempt);
  if (!forThisAttempt.length) {
    return { status: 'waiting', truncatedTree: listed.truncated, recordedAttempts: [], unreadable: [] };
  }
  // Only attempts up to the one being viewed, so the page shows what was known at that attempt.
  const visible = same.filter((r) => !(r.runId === String(run.id) && r.runAttempt > attempt));
  const history = listed.refs
    .filter((r) => r.sha !== sha)
    .sort((a, b) => (BigInt(a.runId) < BigInt(b.runId) ? -1 : BigInt(a.runId) > BigInt(b.runId) ? 1 : 0))
    .slice(-historyLimit);
  const shards: AttemptShard[] = [];
  const unreadable: string[] = [];
  await Promise.all(
    [...history, ...visible].map(async (r) => {
      try {
        shards.push(decodeShard(await gh.getBlob(owner, repo, r.blob)));
      } catch (e) {
        unreadable.push(`${r.path}: ${(e as Error).message}`);
      }
    }),
  );
  const report = analyze(shards, { repo: `${owner}/${repo}`, sha });
  const recordedAttempts = shards
    .filter((s) => s.attempt.sha.toLowerCase() === sha)
    .map(({ attempt: a }) => ({ runId: a.runId, runAttempt: a.runAttempt, jobKey: a.jobKey, job: a.job, settingsKey: a.settingsKey, testOutcome: a.testOutcome, counts: a.counts, links: a.links, recordedAt: a.recordedAt, reports: a.reports, settings: a.settings }))
    .sort((a, b) => (a.runId === b.runId ? a.runAttempt - b.runAttempt : BigInt(a.runId) < BigInt(b.runId) ? -1 : 1));
  return { status: 'ready', truncatedTree: listed.truncated, recordedAttempts, report, unreadable };
}

export async function buildLiveRunView(gh: GitHubClient, owner: string, repo: string, runId: string, attemptParam: number | undefined, branch: string, historyLimit: number): Promise<LiveRunView> {
  const latest = await gh.getRun(owner, repo, runId);
  const attempt = attemptParam && attemptParam >= 1 && attemptParam <= latest.run_attempt ? attemptParam : latest.run_attempt;
  const run = attempt === latest.run_attempt ? latest : await gh.getRunAttempt(owner, repo, runId, attempt);
  const jobs = await gh.listJobsForAttempt(owner, repo, runId, attempt);
  const flakeprint = await loadFlakeprint(gh, owner, repo, branch, { id: run.id, head_sha: run.head_sha }, attempt, historyLimit);
  const runDone = run.status === 'completed';
  return {
    run: {
      id: run.id, name: run.name, run_number: run.run_number, run_attempt: run.run_attempt, status: run.status, conclusion: run.conclusion,
      head_sha: run.head_sha, head_branch: run.head_branch, event: run.event, html_url: run.html_url, created_at: run.created_at, updated_at: run.updated_at,
      ...(run.display_title ? { display_title: run.display_title } : {}),
    },
    attempt,
    latestAttempt: latest.run_attempt,
    jobs: jobs.map((j) => ({ id: j.id, name: j.name, status: j.status, conclusion: j.conclusion, started_at: j.started_at, completed_at: j.completed_at, html_url: j.html_url, steps: j.steps ?? [] })),
    flakeprint,
    // Keep polling while the run is going, or briefly after it ends in case the shard push lands late.
    live: !runDone || (flakeprint.status === 'waiting' && Date.now() - Date.parse(run.updated_at) < 5 * 60 * 1000),
    fetchedAt: new Date().toISOString(),
  };
}
