import 'server-only';
import { DEFAULT_CLASSIFY_OPTIONS, analyze, dedupeShards } from '@flakeprint/core';
import type { Finding, TestState } from '@flakeprint/core';
import type { RepoHistory } from '@/features/history/load';

export type FindingState = Exclude<TestState, 'healthy'>;

/** Labels and the decision rule of each per-commit state, as the analyzer applies them. */
export const STATES: Array<{ id: FindingState; label: string; rule: string }> = [
  { id: 'confirmed-flaky', label: 'Confirmed flaky', rule: 'Failed and passed in separate attempts or runs on the same commit and settings.' },
  { id: 'suspected-flaky', label: 'Suspected flaky', rule: 'Passed only after the test framework re-ran it inside one attempt.' },
  { id: 'new-failure', label: 'New failure', rule: 'Failed with no same-commit evidence of flakiness. A first failure is never called flaky.' },
  { id: 'broken', label: 'Broken', rule: `Failed in every execution: at least ${DEFAULT_CLASSIFY_OPTIONS.brokenMinRuns} consecutive failures with no pass between them.` },
  { id: 'recovering', label: 'Recovering', rule: `Passes now, but has fewer than ${DEFAULT_CLASSIFY_OPTIONS.recoveryRuns} consecutive passes since its last failure.` },
];

export const stateLabel = (s: string) => STATES.find((x) => x.id === s)?.label ?? s;

export interface FindingView {
  repo: string;
  state: FindingState;
  label: string;
  idHash: string;
  name: string;
  file: string;
  sha: string;
  settingsKey: string;
  pattern: string;
  confidence: string;
  explanation: string;
  recordedAt: string;
  failures: number;
  consecutivePasses: number;
  fingerprint: string | undefined;
  evidence: Array<{ outcome: string; runId: string; runAttempt: number; relation: string; sha: string; fingerprint: string | undefined; href: string }>;
}

function view(repo: string, f: Finding): FindingView {
  const ev = f.evidence.filter((e) => e.outcome !== 'missing');
  return {
    repo,
    state: f.state,
    label: stateLabel(f.state),
    idHash: f.idHash,
    name: f.name,
    file: f.file,
    sha: f.sha,
    settingsKey: f.settingsKey,
    pattern: f.pattern,
    confidence: f.confidence,
    explanation: f.explanation,
    recordedAt: f.evidence.reduce((t, e) => (e.recordedAt > t ? e.recordedAt : t), ''),
    failures: ev.filter((e) => e.outcome === 'failed' || e.outcome === 'error').length,
    consecutivePasses: f.history.consecutivePassesSinceFailure,
    fingerprint: f.fingerprints[0],
    evidence: f.evidence.map((e) => ({ outcome: e.outcome === 'passed' ? 'PASS' : e.outcome === 'missing' ? 'MISSING' : e.outcome === 'skipped' ? 'SKIP' : 'FAIL', runId: e.runId, runAttempt: e.runAttempt, relation: e.relation, sha: e.sha, fingerprint: e.fingerprint, href: e.links.job ?? e.links.attempt })),
  };
}

/**
 * Findings of the most recent recorded commits (newest first), one per test and settings: the
 * same analyzer the Action runs, applied to each commit with only the history before it.
 */
export function recentFindings(h: RepoHistory, repo: string, commits = 10): FindingView[] {
  const shards = dedupeShards(h.shards);
  const latest = new Map<string, string>();
  for (const s of shards) {
    const sha = s.attempt.sha.toLowerCase();
    if ((latest.get(sha) ?? '') < s.attempt.recordedAt) latest.set(sha, s.attempt.recordedAt);
  }
  const shas = [...latest.entries()].sort((a, b) => (a[1] < b[1] ? 1 : -1)).slice(0, commits).map(([sha]) => sha);
  const seen = new Set<string>();
  const out: FindingView[] = [];
  for (const sha of shas) {
    for (const f of analyze(shards, { repo, sha }).findings) {
      const k = `${f.testId}\0${f.settingsKey}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(view(repo, f));
    }
  }
  return out.sort((a, b) => (a.recordedAt < b.recordedAt ? 1 : -1));
}

export interface ProjectSummary {
  owner: string;
  name: string;
  fullName: string;
  exists: boolean;
  tracked: number;
  healthy: number;
  flaky: number;
  broken: number;
  attempts: number;
  /** healthy / tracked, in percent; undefined before anything was recorded. */
  healthyRate: number | undefined;
  /** Workflow and job names seen in the history, e.g. "CI · test". */
  suites: string[];
  lastRecordedAt: string | undefined;
}

export function projectSummary(owner: string, name: string, h: RepoHistory): ProjectSummary {
  const o = h.overview;
  const suites = [...new Set(dedupeShards(h.shards).map((s) => `${s.attempt.workflow} · ${s.attempt.job}`))];
  return {
    owner,
    name,
    fullName: `${owner}/${name}`,
    exists: h.exists,
    tracked: o.tracked,
    healthy: o.healthy,
    flaky: o.flaky,
    broken: o.broken,
    attempts: o.attempts,
    healthyRate: o.tracked ? Math.round((o.healthy / o.tracked) * 1000) / 10 : undefined,
    suites,
    lastRecordedAt: o.lastRecordedAt,
  };
}

/** "5m ago", "3h ago", "2d ago". */
export function ago(iso: string | undefined, now = Date.now()): string {
  if (!iso) return '—';
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86_400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86_400)}d ago`;
}

/** The last path segment of a test file, or the test name when there is no file. */
export function shortName(f: { file: string; name: string }): string {
  const base = f.file ? f.file.split('/').pop()! : '';
  return base || f.name;
}
