import { dedupeShards } from './classify.ts';
import { isFailure } from './record.ts';
import { branchOf } from './stats.ts';
import type { TestStats } from './stats.ts';
import type { AttemptShard } from './types.ts';

export type Period = 'day' | 'week' | 'month';

export interface PeriodRow {
  period: string;
  attempts: number;
  executions: number;
  failures: number;
  /** Failures on commit+settings groups where the same test also passed (flaky failures). */
  flakyFailures: number;
  /** Distinct tests with a flaky failure in the period. */
  flakyTests: number;
  /** Recorded test minutes of attempts that failed only because of flaky tests (re-run cost). */
  ciMinutesLost: number;
  testMinutes: number;
}

export function periodKey(iso: string, period: Period): string {
  const d = new Date(iso);
  if (period === 'month') return iso.slice(0, 7);
  if (period === 'day') return iso.slice(0, 10);
  // ISO week: Monday of the week.
  const day = (d.getUTCDay() + 6) % 7;
  const monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day));
  return `W ${monday.toISOString().slice(0, 10)}`;
}

/** Which (test, settings, sha) groups contain both a failure and a pass. */
function flakyGroups(shards: AttemptShard[]): Set<string> {
  const seen = new Map<string, number>();
  for (const s of shards) {
    for (const r of s.results) {
      if (r.outcome === 'skipped') continue;
      const k = `${r.testId}|${s.attempt.settingsKey}|${s.attempt.sha.toLowerCase()}`;
      seen.set(k, (seen.get(k) ?? 0) | (isFailure(r.outcome) ? 1 : 2));
    }
  }
  return new Set([...seen].filter(([, v]) => v === 3).map(([k]) => k));
}

export interface AnalyticsFilter {
  branch?: string;
  settingsKey?: string;
  from?: string;
  to?: string;
}

export function filterShards(shards: AttemptShard[], f: AnalyticsFilter): AttemptShard[] {
  return shards.filter((s) => {
    if (f.branch && branchOf(s.attempt) !== f.branch) return false;
    if (f.settingsKey && s.attempt.settingsKey !== f.settingsKey) return false;
    if (f.from && s.attempt.recordedAt < f.from) return false;
    if (f.to && s.attempt.recordedAt >= f.to) return false;
    return true;
  });
}

/** Time series per day/week/month. */
export function periodSeries(all: AttemptShard[], period: Period): PeriodRow[] {
  const shards = dedupeShards(all);
  const flaky = flakyGroups(shards);
  const rows = new Map<string, PeriodRow & { _tests: Set<string> }>();
  for (const s of shards) {
    const key = periodKey(s.attempt.recordedAt, period);
    const row = rows.get(key) ?? { period: key, attempts: 0, executions: 0, failures: 0, flakyFailures: 0, flakyTests: 0, ciMinutesLost: 0, testMinutes: 0, _tests: new Set<string>() };
    row.attempts++;
    const minutes = s.results.reduce((t, r) => t + r.durationMs, 0) / 60_000;
    row.testMinutes += minutes;
    let failed = 0;
    let flakyFailed = 0;
    for (const r of s.results) {
      if (r.outcome === 'skipped') continue;
      row.executions++;
      if (!isFailure(r.outcome)) continue;
      row.failures++;
      failed++;
      if (flaky.has(`${r.testId}|${s.attempt.settingsKey}|${s.attempt.sha.toLowerCase()}`)) {
        row.flakyFailures++;
        flakyFailed++;
        row._tests.add(r.testId);
      }
    }
    if (failed > 0 && failed === flakyFailed && s.attempt.testOutcome === 'failure') row.ciMinutesLost += minutes;
    rows.set(key, row);
  }
  return [...rows.values()]
    .map(({ _tests, ...r }) => ({ ...r, flakyTests: _tests.size, ciMinutesLost: round(r.ciMinutesLost), testMinutes: round(r.testMinutes) }))
    .sort((a, b) => a.period.localeCompare(b.period));
}

const round = (x: number) => Math.round(x * 100) / 100;

export interface GroupRow {
  key: string;
  attempts: number;
  executions: number;
  failures: number;
  flakyFailures: number;
  failureRate: number;
  flakyRate: number;
}

/** Compare branches, settings keys (suites / environments), OS, or workflows. */
export function compareBy(all: AttemptShard[], dim: 'branch' | 'settings' | 'os' | 'workflow' | 'job'): GroupRow[] {
  const shards = dedupeShards(all);
  const flaky = flakyGroups(shards);
  const rows = new Map<string, GroupRow>();
  for (const s of shards) {
    const a = s.attempt;
    const key = dim === 'branch' ? branchOf(a) : dim === 'settings' ? `${a.settingsKey} ${a.job}${a.settings.extra ? ` (${a.settings.extra})` : ''}${a.settings.matrix ? ` ${JSON.stringify(a.settings.matrix)}` : ''}` : dim === 'os' ? `${a.settings.os}/${a.settings.arch}` : dim === 'workflow' ? a.workflow : a.job;
    const row = rows.get(key) ?? { key, attempts: 0, executions: 0, failures: 0, flakyFailures: 0, failureRate: 0, flakyRate: 0 };
    row.attempts++;
    for (const r of s.results) {
      if (r.outcome === 'skipped') continue;
      row.executions++;
      if (isFailure(r.outcome)) {
        row.failures++;
        if (flaky.has(`${r.testId}|${a.settingsKey}|${a.sha.toLowerCase()}`)) row.flakyFailures++;
      }
    }
    rows.set(key, row);
  }
  return [...rows.values()]
    .map((r) => ({ ...r, failureRate: r.executions ? r.failures / r.executions : 0, flakyRate: r.executions ? r.flakyFailures / r.executions : 0 }))
    .sort((a, b) => b.flakyFailures - a.flakyFailures || b.executions - a.executions);
}

/** Before/after a date (e.g. when a fix landed), per test or for the whole repo. */
export function beforeAfter(all: AttemptShard[], splitIso: string, testId?: string) {
  const side = (list: AttemptShard[]) => {
    const flaky = flakyGroups(list);
    let executions = 0;
    let failures = 0;
    let flakyFailures = 0;
    for (const s of list)
      for (const r of s.results) {
        if (r.outcome === 'skipped' || (testId && r.testId !== testId)) continue;
        executions++;
        if (isFailure(r.outcome)) {
          failures++;
          if (flaky.has(`${r.testId}|${s.attempt.settingsKey}|${s.attempt.sha.toLowerCase()}`)) flakyFailures++;
        }
      }
    return { attempts: list.length, executions, failures, flakyFailures, failureRate: executions ? failures / executions : 0, flakyRate: executions ? flakyFailures / executions : 0 };
  };
  const shards = dedupeShards(all);
  return { split: splitIso, before: side(shards.filter((s) => s.attempt.recordedAt < splitIso)), after: side(shards.filter((s) => s.attempt.recordedAt >= splitIso)) };
}

/** CSV with RFC 4180 quoting, and formula-injection protection for spreadsheet apps. */
export function toCsv(rows: Array<Record<string, unknown>>): string {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]!);
  const cell = (v: unknown) => {
    let s = v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n') + '\n';
}

/** Flat export row per test. */
export function statsRow(s: TestStats, health?: string): Record<string, unknown> {
  return {
    testId: s.testId,
    idHash: s.idHash,
    name: s.name,
    file: s.file,
    health: health ?? '',
    executions: s.executions,
    failures: s.failures,
    flipCommits: s.flipCommits,
    brokenCommits: s.brokenCommits,
    flakeRate: round4(s.flakeRate.mean),
    flakeRateLower: round4(s.flakeRate.lower),
    flakeRateUpper: round4(s.flakeRate.upper),
    scoreShown: s.flakeRate.shown,
    failRate7d: round4(s.windows.d7.rate),
    failRate30d: round4(s.windows.d30.rate),
    failRate90d: round4(s.windows.d90.rate),
    meanDurationMs: s.duration.meanMs,
    durationTrendPct: s.duration.trendPct,
    timeouts: s.duration.timeouts,
    blockedAttempts: s.impact.blockedAttempts,
    ciMinutesLost: s.impact.ciMinutesLost,
    severity: s.impact.severity,
    firstFailure: s.firstFailure?.recordedAt ?? '',
    lastFailure: s.lastFailure?.recordedAt ?? '',
    changePoint: s.changePoint ? `${s.changePoint.kind}@${s.changePoint.at.recordedAt}` : '',
  };
}
const round4 = (x: number) => Math.round(x * 10_000) / 10_000;

/** Line diff (LCS) for comparing failed vs passed output. */
export function lineDiff(a: string, b: string): Array<{ op: ' ' | '-' | '+'; line: string }> {
  const x = a.split('\n');
  const y = b.split('\n');
  if (x.length * y.length > 250_000) return [...x.map((line) => ({ op: '-' as const, line })), ...y.map((line) => ({ op: '+' as const, line }))];
  const dp = Array.from({ length: x.length + 1 }, () => new Array<number>(y.length + 1).fill(0));
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) dp[i]![j] = x[i] === y[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
  const out: Array<{ op: ' ' | '-' | '+'; line: string }> = [];
  let i = 0;
  let j = 0;
  while (i < x.length && j < y.length) {
    if (x[i] === y[j]) {
      out.push({ op: ' ', line: x[i]! });
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) out.push({ op: '-', line: x[i++]! });
    else out.push({ op: '+', line: y[j++]! });
  }
  while (i < x.length) out.push({ op: '-', line: x[i++]! });
  while (j < y.length) out.push({ op: '+', line: y[j++]! });
  return out;
}
