import { betaPosterior } from './beta.ts';
import type { Posterior } from './beta.ts';
import { compareAttempts, dedupeShards } from './classify.ts';
import { isFailure } from './record.ts';
import type { AttemptRecord, AttemptShard, FailureKind, TestResult } from './types.ts';

/** One execution of one test, flattened with its attempt metadata. */
export interface Execution {
  runId: string;
  runAttempt: number;
  jobKey: string;
  sha: string;
  ref: string;
  branch: string;
  settingsKey: string;
  recordedAt: string;
  outcome: TestResult['outcome'];
  failed: boolean;
  durationMs: number;
  timeout: boolean;
  fingerprint?: string;
  failureKind?: FailureKind;
  message?: string;
  testOutcome: AttemptRecord['testOutcome'];
  links: AttemptRecord['links'];
  os: string;
  arch: string;
  matrix?: unknown;
  runner?: string;
  runnerImage?: string;
  depsHash?: string;
  prNumber?: number;
}

export interface RateBucket {
  executions: number;
  failures: number;
  rate: number;
}

export interface ChangePoint {
  kind: 'became-flaky' | 'recovered';
  /** First execution of the new regime. */
  at: { runId: string; runAttempt: number; sha: string; recordedAt: string };
  rateBefore: number;
  rateAfter: number;
  /** Log-likelihood ratio of the two-segment model over one segment. */
  llr: number;
}

export interface TestStats {
  testId: string;
  idHash: string;
  name: string;
  file: string;
  settingsKeys: string[];
  executions: number;
  failures: number;
  passes: number;
  /** Commits (per settings) with both a failure and a pass — same-commit flake evidence. */
  flipCommits: number;
  /** Commits (per settings) where every execution failed, with at least two executions. */
  brokenCommits: number;
  /**
   * Flake rate: P(an execution fails) counted only on commits where the test also passed with the
   * same settings, so real regressions do not inflate it. Beta-Binomial posterior, Jeffreys prior.
   */
  flakeRate: Posterior & { shown: boolean; explanation: string };
  windows: { d7: RateBucket; d30: RateBucket; d90: RateBucket };
  firstFailure?: Pick<Execution, 'runId' | 'runAttempt' | 'sha' | 'recordedAt' | 'links'>;
  lastFailure?: Pick<Execution, 'runId' | 'runAttempt' | 'sha' | 'recordedAt' | 'links'>;
  lastPass?: Pick<Execution, 'runId' | 'runAttempt' | 'sha' | 'recordedAt' | 'links'>;
  /** Times the test passed `recoveryRuns` times in a row after a failure. */
  recoveries: Array<{ runId: string; recordedAt: string }>;
  duration: { meanMs: number; p95Ms: number; maxMs: number; recentMeanMs: number; earlierMeanMs: number; trendPct: number; timeouts: number; series: Array<{ recordedAt: string; durationMs: number; failed: boolean }> };
  breakdown: Record<'branch' | 'os' | 'arch' | 'matrix' | 'runner' | 'deps', Record<string, RateBucket>>;
  changePoint?: ChangePoint;
  failureKinds: Partial<Record<FailureKind, number>>;
  fingerprints: Array<{ fingerprint: string; count: number; lastSeen: string; sample?: string }>;
  impact: {
    /** Attempts whose test step failed because of this test while the same commit also passed it. */
    blockedAttempts: number;
    /** Distinct pull requests with a blocked attempt. */
    blockedPrs: number;
    /** Estimated CI minutes spent re-running blocked attempts (sum of their recorded test time). */
    ciMinutesLost: number;
    /** Ranking score: rate × frequency × cost. Higher means fix first. */
    severity: number;
  };
  /** Executions oldest first (kept for timelines). */
  timeline: Execution[];
}

export interface StatsOptions {
  /** Executions on mixed commits needed before a flake rate is shown. */
  minRuns: number;
  /** Consecutive passes after a failure that count as a recovery. */
  recoveryRuns: number;
  /** Minimum LLR for a change point. */
  changePointLlr: number;
  /** Minimum executions on each side of a change point. */
  changePointMinSegment: number;
  credibleLevel: number;
  now?: Date;
}

export const DEFAULT_STATS_OPTIONS: StatsOptions = { minRuns: 5, recoveryRuns: 5, changePointLlr: 4, changePointMinSegment: 5, credibleLevel: 0.9 };

export function branchOf(a: Pick<AttemptRecord, 'ref' | 'env'>): string {
  return a.env?.branch ?? a.ref.replace(/^refs\/(heads|tags)\//, '').replace(/^refs\/pull\/(\d+)\/merge$/, 'pr-$1');
}

function matrixLabels(m: unknown): string[] {
  if (m === undefined || m === null) return ['(none)'];
  if (typeof m !== 'object') return [String(m)];
  return Object.entries(m as Record<string, unknown>).map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : String(v)}`);
}

/** Flatten shards into executions per test, oldest first. Skipped results are dropped. */
export function executionsByTest(shards: AttemptShard[]): Map<string, { sample: TestResult; executions: Execution[] }> {
  const out = new Map<string, { sample: TestResult; executions: Execution[] }>();
  for (const s of dedupeShards(shards)) {
    const a = s.attempt;
    for (const r of s.results) {
      if (r.outcome === 'skipped') continue;
      const e: Execution = {
        runId: a.runId,
        runAttempt: a.runAttempt,
        jobKey: a.jobKey,
        sha: a.sha.toLowerCase(),
        ref: a.ref,
        branch: branchOf(a),
        settingsKey: a.settingsKey,
        recordedAt: a.recordedAt,
        outcome: r.outcome,
        failed: isFailure(r.outcome),
        durationMs: r.durationMs,
        timeout: r.timeout,
        testOutcome: a.testOutcome,
        links: a.links,
        os: a.settings.os,
        arch: a.settings.arch,
      };
      if (r.fingerprint) e.fingerprint = r.fingerprint;
      if (r.failureKind) e.failureKind = r.failureKind;
      if (r.message) e.message = r.message;
      if (a.settings.matrix !== undefined) e.matrix = a.settings.matrix;
      if (a.env?.runnerName) e.runner = a.env.runnerName;
      if (a.env?.runnerImage) e.runnerImage = a.env.runnerImage;
      if (a.env?.depsHash) e.depsHash = a.env.depsHash;
      if (a.prNumber !== undefined) e.prNumber = a.prNumber;
      const t = out.get(r.testId) ?? { sample: r, executions: [] };
      t.executions.push(e);
      out.set(r.testId, t);
    }
  }
  return out;
}

function bucket(list: Execution[]): RateBucket {
  const failures = list.filter((e) => e.failed).length;
  return { executions: list.length, failures, rate: list.length ? failures / list.length : 0 };
}

function bernoulliLL(k: number, n: number): number {
  if (n === 0) return 0;
  const p = k / n;
  return (k ? k * Math.log(p) : 0) + (n - k ? (n - k) * Math.log(1 - p) : 0);
}

/** Single change point by binary segmentation on the failure indicator sequence. */
export function detectChangePoint(seq: Array<Pick<Execution, 'failed' | 'runId' | 'runAttempt' | 'sha' | 'recordedAt'>>, minSegment: number, minLlr: number): ChangePoint | undefined {
  const n = seq.length;
  if (n < 2 * minSegment) return undefined;
  const prefix = [0];
  for (const e of seq) prefix.push(prefix[prefix.length - 1]! + (e.failed ? 1 : 0));
  const total = prefix[n]!;
  const base = bernoulliLL(total, n);
  let best: { i: number; llr: number } | undefined;
  for (let i = minSegment; i <= n - minSegment; i++) {
    const k1 = prefix[i]!;
    const llr = bernoulliLL(k1, i) + bernoulliLL(total - k1, n - i) - base;
    if (!best || llr > best.llr) best = { i, llr };
  }
  if (!best || best.llr < minLlr) return undefined;
  const before = prefix[best.i]! / best.i;
  const after = (total - prefix[best.i]!) / (n - best.i);
  const at = seq[best.i]!;
  return { kind: after > before ? 'became-flaky' : 'recovered', at: { runId: at.runId, runAttempt: at.runAttempt, sha: at.sha, recordedAt: at.recordedAt }, rateBefore: before, rateAfter: after, llr: best.llr };
}

const pick = (e: Execution) => ({ runId: e.runId, runAttempt: e.runAttempt, sha: e.sha, recordedAt: e.recordedAt, links: e.links });

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!;
}

/** Per-test reliability statistics over all recorded history. */
export function buildTestStats(shards: AttemptShard[], options: Partial<StatsOptions> = {}): TestStats[] {
  const opts = { ...DEFAULT_STATS_OPTIONS, ...options };
  const now = (opts.now ?? new Date()).getTime();
  const deduped = dedupeShards(shards);
  // Recorded test time per attempt: the cost of re-running it.
  const attemptMinutes = new Map<string, number>();
  for (const s of deduped) {
    const k = `${s.attempt.runId}|${s.attempt.runAttempt}|${s.attempt.jobKey}`;
    attemptMinutes.set(k, s.results.reduce((t, r) => t + r.durationMs, 0) / 60_000);
  }
  const byTest = executionsByTest(deduped);
  const out: TestStats[] = [];
  for (const [testId, { sample, executions }] of byTest) {
    const groups = new Map<string, Execution[]>();
    for (const e of executions) {
      const k = `${e.settingsKey}|${e.sha}`;
      groups.set(k, [...(groups.get(k) ?? []), e]);
    }
    let k = 0;
    let n = 0;
    let flipCommits = 0;
    let brokenCommits = 0;
    const blocked: Execution[] = [];
    for (const g of groups.values()) {
      const f = g.filter((e) => e.failed).length;
      if (f < g.length) {
        n += g.length;
        k += f;
        if (f > 0) {
          flipCommits++;
          for (const e of g) if (e.failed && e.testOutcome === 'failure') blocked.push(e);
        }
      } else if (g.length >= 2) brokenCommits++;
    }
    const post = betaPosterior(k, n, opts.credibleLevel);
    const shown = n >= opts.minRuns;
    const pct = (x: number) => `${(x * 100).toFixed(x < 0.1 ? 1 : 0)}%`;
    const explanation = shown
      ? `${k} failure(s) in ${n} executions on ${groups.size - brokenCommits} commit/settings group(s) where it also passed. Estimated flake rate ${pct(post.mean)} (${Math.round(opts.credibleLevel * 100)}% credible interval ${pct(post.lower)}–${pct(post.upper)}).`
      : `Not enough evidence: ${n} execution(s) on commits where it also passed; ${opts.minRuns} needed before a rate is shown.`;

    const within = (days: number) => executions.filter((e) => now - Date.parse(e.recordedAt) <= days * 86_400_000);
    const failuresList = executions.filter((e) => e.failed);
    const passesList = executions.filter((e) => !e.failed);

    const recoveries: TestStats['recoveries'] = [];
    let seenFailure = false;
    let streak = 0;
    for (const e of executions) {
      if (e.failed) {
        seenFailure = true;
        streak = 0;
      } else if (seenFailure && ++streak === opts.recoveryRuns) {
        recoveries.push({ runId: e.runId, recordedAt: e.recordedAt });
        seenFailure = false;
      }
    }

    const durs = executions.map((e) => e.durationMs);
    const sorted = [...durs].sort((a, b) => a - b);
    const half = Math.floor(durs.length / 2);
    const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
    const earlier = mean(durs.slice(0, half));
    const recent = mean(durs.slice(half));

    const breakdown: TestStats['breakdown'] = { branch: {}, os: {}, arch: {}, matrix: {}, runner: {}, deps: {} };
    const add = (dim: keyof TestStats['breakdown'], key: string, e: Execution) => {
      const b = (breakdown[dim][key] ??= { executions: 0, failures: 0, rate: 0 });
      b.executions++;
      if (e.failed) b.failures++;
      b.rate = b.failures / b.executions;
    };
    for (const e of executions) {
      add('branch', e.branch, e);
      add('os', e.os, e);
      add('arch', e.arch, e);
      for (const m of matrixLabels(e.matrix)) add('matrix', m, e);
      add('runner', e.runnerImage ?? e.runner ?? '(unknown)', e);
      add('deps', e.depsHash ?? '(unknown)', e);
    }

    const kinds: TestStats['failureKinds'] = {};
    const fps = new Map<string, { fingerprint: string; count: number; lastSeen: string; sample?: string }>();
    for (const e of failuresList) {
      if (e.failureKind) kinds[e.failureKind] = (kinds[e.failureKind] ?? 0) + 1;
      if (e.fingerprint) {
        const x = fps.get(e.fingerprint) ?? { fingerprint: e.fingerprint, count: 0, lastSeen: e.recordedAt };
        x.count++;
        x.lastSeen = e.recordedAt;
        if (!x.sample && e.message) x.sample = e.message.split('\n', 1)[0]!;
        fps.set(e.fingerprint, x);
      }
    }

    // Change point on the non-broken sequence: consistent breakage is a regression, not flakiness.
    const brokenKeys = new Set([...groups].filter(([, g]) => g.length >= 2 && g.every((e) => e.failed)).map(([key]) => key));
    const seq = executions.filter((e) => !brokenKeys.has(`${e.settingsKey}|${e.sha}`));
    const cp = detectChangePoint(seq, opts.changePointMinSegment, opts.changePointLlr);

    const ciMinutesLost = blocked.reduce((t, e) => t + (attemptMinutes.get(`${e.runId}|${e.runAttempt}|${e.jobKey}`) ?? 0), 0);
    const spanDays = executions.length > 1 ? Math.max(1, (Date.parse(executions[executions.length - 1]!.recordedAt) - Date.parse(executions[0]!.recordedAt)) / 86_400_000) : 1;
    const perDay = executions.length / spanDays;
    const severity = shown && flipCommits > 0 ? post.mean * perDay * (1 + mean(durs) / 60_000) + blocked.length * 0.5 + ciMinutesLost : 0;

    const s: TestStats = {
      testId,
      idHash: sample.idHash,
      name: sample.name,
      file: sample.file,
      settingsKeys: [...new Set(executions.map((e) => e.settingsKey))],
      executions: executions.length,
      failures: failuresList.length,
      passes: passesList.length,
      flipCommits,
      brokenCommits,
      flakeRate: { ...post, shown, explanation },
      windows: { d7: bucket(within(7)), d30: bucket(within(30)), d90: bucket(within(90)) },
      recoveries,
      duration: {
        meanMs: Math.round(mean(durs)),
        p95Ms: percentile(sorted, 0.95),
        maxMs: sorted[sorted.length - 1] ?? 0,
        recentMeanMs: Math.round(recent),
        earlierMeanMs: Math.round(earlier),
        trendPct: earlier > 0 ? Math.round(((recent - earlier) / earlier) * 100) : 0,
        timeouts: executions.filter((e) => e.timeout).length,
        series: executions.map((e) => ({ recordedAt: e.recordedAt, durationMs: e.durationMs, failed: e.failed })),
      },
      breakdown,
      failureKinds: kinds,
      fingerprints: [...fps.values()].sort((a, b) => b.count - a.count),
      impact: {
        blockedAttempts: blocked.length,
        blockedPrs: new Set(blocked.map((e) => e.prNumber).filter((x) => x !== undefined)).size,
        ciMinutesLost: Math.round(ciMinutesLost * 10_000) / 10_000,
        severity: Math.round(severity * 1000) / 1000,
      },
      timeline: executions,
    };
    if (failuresList.length) {
      s.firstFailure = pick(failuresList[0]!);
      s.lastFailure = pick(failuresList[failuresList.length - 1]!);
    }
    if (passesList.length) s.lastPass = pick(passesList[passesList.length - 1]!);
    if (cp) s.changePoint = cp;
    out.push(s);
  }
  return out.sort((a, b) => b.impact.severity - a.impact.severity || b.flakeRate.mean - a.flakeRate.mean || a.testId.localeCompare(b.testId));
}

export interface RepoOverview {
  tracked: number;
  healthy: number;
  flaky: number;
  broken: number;
  newlyDetected: number;
  recovered: number;
  critical: number;
  executions: number;
  attempts: number;
  commits: number;
  firstRecordedAt?: string;
  lastRecordedAt?: string;
  ciMinutesLost: number;
  topTimeWasters: Array<Pick<TestStats, 'testId' | 'idHash' | 'name'> & { ciMinutesLost: number; blockedAttempts: number }>;
  recent: Array<Pick<AttemptRecord, 'runId' | 'runAttempt' | 'sha' | 'job' | 'testOutcome' | 'recordedAt' | 'counts' | 'links'>>;
}

/** Latest known state per test, derived from history only (no single-run verdicts). */
export function testHealth(s: TestStats, recentDays = 14, now = Date.now()): 'flaky' | 'broken' | 'recovered' | 'healthy' {
  const last = s.timeline[s.timeline.length - 1];
  const lastGroup = last ? s.timeline.filter((e) => e.sha === last.sha && e.settingsKey === last.settingsKey) : [];
  if (lastGroup.length >= 1 && lastGroup.every((e) => e.failed) && (lastGroup.length >= 2 || s.brokenCommits > 0)) return 'broken';
  if (s.changePoint?.kind === 'recovered' && Date.parse(s.changePoint.at.recordedAt) <= now) {
    const after = s.timeline.filter((e) => Date.parse(e.recordedAt) >= Date.parse(s.changePoint!.at.recordedAt));
    if (after.every((e) => !e.failed)) return 'recovered';
  }
  if (s.recoveries.length && s.lastFailure && Date.parse(s.recoveries[s.recoveries.length - 1]!.recordedAt) > Date.parse(s.lastFailure.recordedAt)) return 'recovered';
  if (s.flipCommits > 0 && s.lastFailure && now - Date.parse(s.lastFailure.recordedAt) <= recentDays * 86_400_000 * 6) return 'flaky';
  return 'healthy';
}

export function repoOverview(shards: AttemptShard[], stats: TestStats[], opts: { now?: Date; newDays?: number } = {}): RepoOverview {
  const now = (opts.now ?? new Date()).getTime();
  const newDays = opts.newDays ?? 7;
  const deduped = dedupeShards(shards);
  let flaky = 0;
  let broken = 0;
  let recovered = 0;
  let healthy = 0;
  let newly = 0;
  let critical = 0;
  for (const s of stats) {
    const h = testHealth(s, 14, now);
    if (h === 'flaky') {
      flaky++;
      const firstFlip = s.timeline.find((e) => e.failed && s.timeline.some((x) => x.sha === e.sha && x.settingsKey === e.settingsKey && !x.failed));
      if (firstFlip && now - Date.parse(firstFlip.recordedAt) <= newDays * 86_400_000) newly++;
      if (s.flakeRate.shown && s.flakeRate.lower >= 0.1) critical++;
    } else if (h === 'broken') broken++;
    else if (h === 'recovered') recovered++;
    else healthy++;
  }
  const sorted = [...deduped].sort((a, b) => compareAttempts(b.attempt, a.attempt));
  const o: RepoOverview = {
    tracked: stats.length,
    healthy,
    flaky,
    broken,
    newlyDetected: newly,
    recovered,
    critical,
    executions: stats.reduce((t, s) => t + s.executions, 0),
    attempts: deduped.length,
    commits: new Set(deduped.map((s) => s.attempt.sha)).size,
    ciMinutesLost: Math.round(stats.reduce((t, s) => t + s.impact.ciMinutesLost, 0) * 100) / 100,
    topTimeWasters: [...stats]
      .filter((s) => s.impact.ciMinutesLost > 0 || s.impact.blockedAttempts > 0)
      .sort((a, b) => b.impact.ciMinutesLost - a.impact.ciMinutesLost || b.impact.blockedAttempts - a.impact.blockedAttempts)
      .slice(0, 10)
      .map((s) => ({ testId: s.testId, idHash: s.idHash, name: s.name, ciMinutesLost: s.impact.ciMinutesLost, blockedAttempts: s.impact.blockedAttempts })),
    recent: sorted.slice(0, 15).map(({ attempt: a }) => ({ runId: a.runId, runAttempt: a.runAttempt, sha: a.sha, job: a.job, testOutcome: a.testOutcome, recordedAt: a.recordedAt, counts: a.counts, links: a.links })),
  };
  if (sorted.length) {
    o.lastRecordedAt = sorted[0]!.attempt.recordedAt;
    o.firstRecordedAt = sorted[sorted.length - 1]!.attempt.recordedAt;
  }
  return o;
}
