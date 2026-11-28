import { betaPosterior } from './beta.ts';
import { sha256Hex, canonicalJson } from './hash.ts';
import { DETECTOR_VERSION } from './record.ts';
import type { Execution, RateBucket, TestStats } from './stats.ts';
import type { AnalysisReport, AttemptShard, Finding } from './types.ts';

/** Pattern categories. Heuristic labels from error text and behaviour — never a diagnosis. */
export type PatternCategory = 'timeout' | 'race-condition' | 'network' | 'randomness' | 'setup' | 'infrastructure' | 'resource' | 'assertion' | 'unknown';

const TEXT_RULES: Array<[PatternCategory, RegExp]> = [
  ['timeout', /time(?:d)?[ -]?out|timeout|exceeded .*time|deadline exceeded|took longer than|not (?:received|ready|found) within \d|within \d+ ?m?s\b/i],
  ['network', /ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up|connection (?:refused|reset)|getaddrinfo|50[234] |network|DNS/i],
  ['race-condition', /race|deadlock|concurren|already (?:in use|exists|locked)|EADDRINUSE|lock (?:wait|timeout)|stale element|detached from (?:the )?DOM|not (?:yet )?(?:visible|attached|ready)|act\(\)|flushSync|order of|interleav/i],
  ['randomness', /random|seed|shuffle|uuid|Math\.random|nondetermin|faker/i],
  ['setup', /beforeAll|beforeEach|afterAll|afterEach|"before (?:all|each)" hook|\bsetUp\b|fixture|conftest|migration|could not (?:start|connect to) (?:the )?(?:database|server|container)|docker|testcontainers/i],
  ['infrastructure', /runner|no space left|ENOSPC|killed|SIGKILL|OOM|out of memory|cancel+ed|lost communication|exit code 137|The operation was canceled/i],
  ['resource', /EMFILE|too many open files|heap|ENOMEM|memory/i],
  ['assertion', /assert|expect(?:ed)?|toBe|toEqual|AssertionError|ComparisonFailure|should/i],
];

export function categorize(message: string | undefined, details?: string): PatternCategory {
  const t = `${message ?? ''}\n${(details ?? '').split('\n').slice(0, 6).join('\n')}`;
  for (const [cat, re] of TEXT_RULES) if (re.test(t)) return cat;
  return 'unknown';
}

export interface PatternSummary {
  primary: PatternCategory;
  counts: Partial<Record<PatternCategory, number>>;
  /** Behavioural signals backing (or contradicting) the text heuristic. */
  signals: string[];
}

function significantEnv(b: Record<string, RateBucket>, label: string): string | undefined {
  const entries = Object.entries(b).filter(([, x]) => x.executions >= 3);
  if (entries.length < 2) return undefined;
  const fails = entries.filter(([, x]) => x.failures > 0);
  if (fails.length === 1 && entries.length > 1) return `failures only on ${label} ${fails[0]![0]} (${fails[0]![1].failures}/${fails[0]![1].executions})`;
  const rates = entries.map(([k, x]) => [k, x.rate] as const).sort((a, z) => z[1] - a[1]);
  if (rates[0]![1] >= 3 * Math.max(0.01, rates[rates.length - 1]![1]) && rates[0]![1] >= 0.1) return `${label} ${rates[0]![0]} fails ${(rates[0]![1] * 100).toFixed(0)}% vs ${(rates[rates.length - 1]![1] * 100).toFixed(0)}% on ${rates[rates.length - 1]![0]}`;
  return undefined;
}

export function patternSummary(s: TestStats): PatternSummary {
  const counts: Partial<Record<PatternCategory, number>> = {};
  for (const e of s.timeline) if (e.failed) {
    const c = categorize(e.message);
    counts[c] = (counts[c] ?? 0) + 1;
  }
  const signals: string[] = [];
  const failDur = s.timeline.filter((e) => e.failed).map((e) => e.durationMs);
  const passDur = s.timeline.filter((e) => !e.failed).map((e) => e.durationMs);
  const avg = (x: number[]) => (x.length ? x.reduce((a, b) => a + b, 0) / x.length : 0);
  if (failDur.length && passDur.length && avg(failDur) > 2 * avg(passDur) && avg(failDur) - avg(passDur) > 500) signals.push(`failing executions are ${(avg(failDur) / Math.max(1, avg(passDur))).toFixed(1)}× slower than passing ones`);
  if (s.duration.timeouts) signals.push(`${s.duration.timeouts} timeout(s) recorded`);
  for (const [dim, label] of [['os', 'OS'], ['runner', 'runner'], ['matrix', 'matrix'], ['deps', 'dependency set']] as const) {
    const sig = significantEnv(s.breakdown[dim], label);
    if (sig) signals.push(sig);
  }
  if (s.fingerprints.length > 2) signals.push(`${s.fingerprints.length} different error fingerprints`);
  let primary = (Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] as PatternCategory | undefined) ?? 'unknown';
  if ((primary === 'unknown' || primary === 'assertion') && signals.some((x) => /only on (OS|runner)/.test(x))) primary = 'infrastructure';
  if (primary === 'assertion' && signals.some((x) => /slower/.test(x))) primary = 'timeout';
  return { primary, counts, signals };
}

export type Recommendation = 'insufficient-evidence' | 'possible-regression' | 'known-flake' | 'likely-environmental' | 'quarantine-review' | 'investigate' | 'healthy';

export interface Advice {
  recommendation: Recommendation;
  summary: string;
  reasons: string[];
  links: Array<{ label: string; href: string }>;
  /** The assistant never decides a merge on its own. */
  decidesMerge: false;
}

/**
 * Explainable reviewer assistant. Every recommendation lists the facts it used. It ranks evidence,
 * it does not decide anything: no recommendation blocks a merge by default.
 */
export function recommend(s: TestStats, health: string, opts: { quarantineRate?: number; minRuns?: number } = {}): Advice {
  const q = opts.quarantineRate ?? 0.05;
  const reasons: string[] = [];
  const links: Advice['links'] = [];
  const p = patternSummary(s);
  const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
  if (s.lastFailure) links.push({ label: 'last failure', href: s.lastFailure.links.attempt });
  if (s.lastPass) links.push({ label: 'last pass', href: s.lastPass.links.attempt });
  const advice = (recommendation: Recommendation, summary: string): Advice => ({ recommendation, summary, reasons, links, decidesMerge: false });

  if (health === 'broken') {
    reasons.push(`the latest commit failed in every execution with the same settings`, `${s.brokenCommits} commit(s) with consistent failures`);
    if (s.flipCommits === 0) reasons.push('no same-commit pass after a failure has ever been recorded');
    return advice('possible-regression', 'Consistent failure: treat as a real regression, not a flake.');
  }
  if (s.flipCommits === 0) {
    if (s.failures === 0) return advice('healthy', 'No failures recorded.');
    reasons.push(`${s.failures} failure(s) but no fail→pass on the same commit and settings`);
    return advice('insufficient-evidence', 'Failures exist but none is proven flaky. Re-run the failed job to collect same-commit evidence.');
  }
  reasons.push(`${s.flipCommits} commit(s) where it both failed and passed with identical settings`);
  if (!s.flakeRate.shown) {
    reasons.push(s.flakeRate.explanation);
    return advice('known-flake', 'Flaky on the same commit, but too few runs for a reliable rate.');
  }
  reasons.push(s.flakeRate.explanation);
  if (p.signals.length) reasons.push(...p.signals);
  if (s.changePoint?.kind === 'became-flaky') reasons.push(`became flaky around ${s.changePoint.at.recordedAt.slice(0, 10)} (commit ${s.changePoint.at.sha.slice(0, 7)}): ${pct(s.changePoint.rateBefore)} → ${pct(s.changePoint.rateAfter)}`);
  if (health === 'recovered') return advice('healthy', 'Recovered: it has passed consistently since its last failure.');
  if (p.primary === 'infrastructure' || p.primary === 'network' || p.signals.some((x) => /only on/.test(x))) {
    reasons.push(`pattern: ${p.primary}`);
    return advice('likely-environmental', 'Failures cluster in one environment or look infrastructural. Check runners and external services first.');
  }
  if (s.flakeRate.lower >= q) {
    reasons.push(`flake-rate lower bound ${pct(s.flakeRate.lower)} ≥ quarantine-review threshold ${pct(q)}`, `${s.impact.blockedAttempts} blocked attempt(s), ${s.impact.ciMinutesLost} CI minutes re-run`);
    return advice('quarantine-review', 'Reliably flaky and costly. Consider a time-boxed quarantine with an owner, and fix it.');
  }
  if (s.changePoint?.kind === 'became-flaky') return advice('investigate', 'It started failing intermittently at a specific point. Look at changes around that commit.');
  return advice('known-flake', `Known intermittent failure (${p.primary}). Low rate; track it.`);
}

/** Recovery is verified only after enough stable evidence: N passes since the last failure and a low upper bound. */
export function recoveryVerified(s: TestStats, runs = 10, maxUpper = 0.2): { verified: boolean; reason: string } {
  if (!s.lastFailure) return { verified: true, reason: 'never failed' };
  const since = s.timeline.filter((e) => e.recordedAt > s.lastFailure!.recordedAt);
  if (since.some((e) => e.failed)) return { verified: false, reason: 'failed again' };
  if (since.length < runs) return { verified: false, reason: `${since.length}/${runs} passes since the last failure` };
  const upper = betaPosterior(0, since.length, 0.9).upper;
  return upper <= maxUpper ? { verified: true, reason: `${since.length} consecutive passes since ${s.lastFailure.recordedAt.slice(0, 10)}` } : { verified: false, reason: 'not enough passes for a confident recovery' };
}

export interface AttemptComparison {
  test: { failed: Execution; passed: Execution };
  sameCommit: boolean;
  sameSettings: boolean;
  differences: Array<{ field: string; failed: string; passed: string }>;
  durationDeltaMs: number;
  /** Other tests that failed in the failed attempt (co-failures hint at shared causes). */
  coFailures: string[];
  failedMessage?: string;
  failedDetails?: string;
}

/** Side-by-side facts for a failed vs passed attempt. */
export function compareExecutions(shards: AttemptShard[], testId: string, fail: { runId: string; runAttempt: number; jobKey: string }, pass: { runId: string; runAttempt: number; jobKey: string }): AttemptComparison | undefined {
  const find = (k: typeof fail) => shards.find((s) => s.attempt.runId === k.runId && s.attempt.runAttempt === k.runAttempt && s.attempt.jobKey === k.jobKey);
  const fs = find(fail);
  const ps = find(pass);
  if (!fs || !ps) return undefined;
  const fr = fs.results.find((r) => r.testId === testId);
  const pr = ps.results.find((r) => r.testId === testId);
  if (!fr || !pr) return undefined;
  const ex = (s: AttemptShard, r: typeof fr): Execution => ({
    runId: s.attempt.runId, runAttempt: s.attempt.runAttempt, jobKey: s.attempt.jobKey, sha: s.attempt.sha, ref: s.attempt.ref, branch: s.attempt.env?.branch ?? s.attempt.ref,
    settingsKey: s.attempt.settingsKey, recordedAt: s.attempt.recordedAt, outcome: r.outcome, failed: r.outcome === 'failed' || r.outcome === 'error', durationMs: r.durationMs, timeout: r.timeout,
    testOutcome: s.attempt.testOutcome, links: s.attempt.links, os: s.attempt.settings.os, arch: s.attempt.settings.arch,
    ...(r.fingerprint ? { fingerprint: r.fingerprint } : {}), ...(r.message ? { message: r.message } : {}),
  });
  const fields: Array<[string, (s: AttemptShard) => unknown]> = [
    ['commit', (s) => s.attempt.sha.slice(0, 12)],
    ['settings key', (s) => s.attempt.settingsKey],
    ['OS / arch', (s) => `${s.attempt.settings.os}/${s.attempt.settings.arch}`],
    ['matrix', (s) => JSON.stringify(s.attempt.settings.matrix ?? null)],
    ['runner', (s) => s.attempt.env?.runnerName ?? '—'],
    ['runner image', (s) => s.attempt.env?.runnerImage ?? '—'],
    ['dependencies (lockfile hash)', (s) => s.attempt.env?.depsHash ?? '—'],
    ['node', (s) => s.attempt.env?.toolVersions?.node ?? '—'],
    ['tests in report', (s) => s.attempt.counts.total],
    ['suite failures', (s) => s.attempt.counts.failed + s.attempt.counts.error],
    ['recorded at', (s) => s.attempt.recordedAt],
    ['detector', (s) => s.attempt.detectorVersion],
  ];
  const differences = fields.map(([field, get]) => ({ field, failed: String(get(fs)), passed: String(get(ps)) })).filter((d) => d.failed !== d.passed);
  const c: AttemptComparison = {
    test: { failed: ex(fs, fr), passed: ex(ps, pr) },
    sameCommit: fs.attempt.sha.toLowerCase() === ps.attempt.sha.toLowerCase(),
    sameSettings: fs.attempt.settingsKey === ps.attempt.settingsKey,
    differences,
    durationDeltaMs: fr.durationMs - pr.durationMs,
    coFailures: fs.results.filter((r) => r.testId !== testId && (r.outcome === 'failed' || r.outcome === 'error')).map((r) => r.testId).slice(0, 20),
  };
  if (fr.message) c.failedMessage = fr.message;
  if (fr.details) c.failedDetails = fr.details;
  return c;
}

/** Immutable, content-addressed record of one detection. Kept even if the classification changes later. */
export interface EvidenceCapsule {
  schema: 'flakeprint.capsule/v1';
  id: string;
  repo: string;
  testId: string;
  idHash: string;
  state: Finding['state'];
  sha: string;
  settingsKey: string;
  pattern: string;
  fingerprints: string[];
  comparisonMethod: 'same-commit-same-settings';
  detectorVersion: string;
  detectedAt: string;
  executions: Array<{ runId: string; runAttempt: number; jobKey: string; outcome: string; fingerprint?: string; recordedAt: string; links: Finding['evidence'][number]['links'] }>;
  explanation: string;
}

export function evidenceCapsule(report: AnalysisReport, f: Finding): EvidenceCapsule {
  const body = {
    schema: 'flakeprint.capsule/v1' as const,
    repo: report.repo,
    testId: f.testId,
    idHash: f.idHash,
    state: f.state,
    sha: f.sha,
    settingsKey: f.settingsKey,
    pattern: f.pattern,
    fingerprints: f.fingerprints,
    comparisonMethod: 'same-commit-same-settings' as const,
    detectorVersion: report.detectorVersion || DETECTOR_VERSION,
    executions: f.evidence
      .filter((e) => e.sha === f.sha)
      .map((e) => ({ runId: e.runId, runAttempt: e.runAttempt, jobKey: e.jobKey, outcome: e.outcome, ...(e.fingerprint ? { fingerprint: e.fingerprint } : {}), recordedAt: e.recordedAt, links: e.links })),
    explanation: f.explanation,
  };
  // The id covers the evidence identity only (runs, attempts, outcomes, fingerprints — not timestamps),
  // so the same evidence always yields the same capsule, even if an attempt is delivered twice.
  const identity = { ...body, executions: body.executions.map(({ recordedAt: _r, ...rest }) => rest) };
  const id = 'cap_' + sha256Hex(canonicalJson(identity)).slice(0, 16);
  return { ...body, id, detectedAt: report.generatedAt };
}

export function capsulePath(c: Pick<EvidenceCapsule, 'idHash' | 'id' | 'sha'>): string {
  return `capsules/${c.idHash}/${c.sha.slice(0, 12)}-${c.id}.json`;
}

export interface FlakeDebtItem {
  testId: string;
  idHash: string;
  name: string;
  owners: string[];
  ageDays: number;
  flakeRate: number;
  ciMinutesLost: number;
  costUsd: number;
}

/** Unresolved flaky tests as technical debt: age, owner, CI cost. */
export function flakeDebt(stats: TestStats[], health: (s: TestStats) => string, opts: { costPerMinuteUsd?: number; owners?: (file: string) => string[]; now?: Date } = {}) {
  const now = (opts.now ?? new Date()).getTime();
  const rate = opts.costPerMinuteUsd ?? 0.008; // GitHub-hosted Linux 2-core list price per minute
  const items: FlakeDebtItem[] = stats
    .filter((s) => health(s) === 'flaky')
    .map((s) => {
      const firstFlip = s.timeline.find((e) => e.failed && s.timeline.some((x) => !x.failed && x.sha === e.sha && x.settingsKey === e.settingsKey));
      return {
        testId: s.testId,
        idHash: s.idHash,
        name: s.name,
        owners: opts.owners?.(s.file) ?? [],
        ageDays: firstFlip ? Math.floor((now - Date.parse(firstFlip.recordedAt)) / 86_400_000) : 0,
        flakeRate: s.flakeRate.mean,
        ciMinutesLost: s.impact.ciMinutesLost,
        costUsd: Math.round(s.impact.ciMinutesLost * rate * 100) / 100,
      };
    })
    .sort((a, b) => b.ciMinutesLost - a.ciMinutesLost || b.ageDays - a.ageDays);
  const byOwner = new Map<string, { owner: string; tests: number; ciMinutesLost: number; oldestDays: number }>();
  for (const i of items) {
    for (const o of i.owners.length ? i.owners : ['(unowned)']) {
      const x = byOwner.get(o) ?? { owner: o, tests: 0, ciMinutesLost: 0, oldestDays: 0 };
      x.tests++;
      x.ciMinutesLost = Math.round((x.ciMinutesLost + i.ciMinutesLost) * 100) / 100;
      x.oldestDays = Math.max(x.oldestDays, i.ageDays);
      byOwner.set(o, x);
    }
  }
  return {
    items,
    totalTests: items.length,
    totalCiMinutes: Math.round(items.reduce((t, i) => t + i.ciMinutesLost, 0) * 100) / 100,
    totalCostUsd: Math.round(items.reduce((t, i) => t + i.costUsd, 0) * 100) / 100,
    costPerMinuteUsd: rate,
    byOwner: [...byOwner.values()].sort((a, b) => b.ciMinutesLost - a.ciMinutesLost),
  };
}

/** Observed facts, built only from recorded evidence. This part never comes from the model. */
export function evidenceFacts(s: TestStats, health: string) {
  const p = patternSummary(s);
  const a = recommend(s, health);
  const fails = s.timeline.filter((e) => e.failed).slice(-8);
  return {
    test: { id: s.testId, name: s.name, file: s.file },
    health,
    flakeRate: { shown: s.flakeRate.shown, mean: round4(s.flakeRate.mean), lower: round4(s.flakeRate.lower), upper: round4(s.flakeRate.upper), explanation: s.flakeRate.explanation },
    executions: s.executions,
    failures: s.failures,
    sameCommitFlipCommits: s.flipCommits,
    consistentlyFailingCommits: s.brokenCommits,
    duration: { meanMs: s.duration.meanMs, p95Ms: s.duration.p95Ms, trendPct: s.duration.trendPct, timeouts: s.duration.timeouts },
    changePoint: s.changePoint ?? null,
    patternHeuristic: { primary: p.primary, counts: p.counts, signals: p.signals },
    environmentBreakdown: Object.fromEntries(Object.entries(s.breakdown).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).slice(0, 8).map(([kk, b]) => [kk, `${b.failures}/${b.executions}`]))])),
    fingerprints: s.fingerprints.slice(0, 5).map((f) => ({ fingerprint: f.fingerprint, count: f.count, sample: f.sample?.slice(0, 300) ?? null })),
    recentFailures: fails.map((e) => ({ when: e.recordedAt, sha: e.sha.slice(0, 7), run: `${e.runId}#${e.runAttempt}`, env: `${e.os}/${e.arch}${e.runnerImage ? ' ' + e.runnerImage : ''}`, durationMs: e.durationMs, message: e.message?.slice(0, 400) ?? null, link: e.links.job ?? e.links.attempt })),
    ruleBasedRecommendation: { recommendation: a.recommendation, reasons: a.reasons },
  };
}

const round4 = (x: number) => Math.round(x * 10_000) / 10_000;
