import { describe, expect, it } from 'vitest';
import { betaCdf, betaPosterior, betaQuantile, buildTestStats, detectChangePoint, evaluate, repoOverview, simulate } from '../src/index.ts';
import { shard } from './helpers.ts';

const sha = (i: number) => i.toString(16).padStart(40, '0');

describe('beta helpers', () => {
  it('matches known values', () => {
    expect(betaCdf(0.5, 2, 2)).toBeCloseTo(0.5, 10);
    expect(betaCdf(0.3, 1, 1)).toBeCloseTo(0.3, 10);
    expect(betaCdf(0.2, 2, 5)).toBeCloseTo(0.34464, 4);
    expect(betaQuantile(0.5, 3, 3)).toBeCloseTo(0.5, 8);
    expect(betaQuantile(betaCdf(0.137, 4.5, 20), 4.5, 20)).toBeCloseTo(0.137, 8);
  });
  it('posterior narrows with evidence', () => {
    const a = betaPosterior(1, 10);
    const b = betaPosterior(10, 100);
    expect(a.mean).toBeCloseTo(1.5 / 11, 10);
    expect(b.upper - b.lower).toBeLessThan(a.upper - a.lower);
    expect(b.lower).toBeGreaterThan(0.05);
    expect(betaPosterior(0, 20).lower).toBe(0);
  });
});

describe('test stats', () => {
  // 20 commits; t flips on commits 3, 8, 13 (fail then pass on re-run); b always fails from commit 15; ok always passes.
  const shards: ReturnType<typeof shard>[] = [];
  for (let c = 1; c <= 20; c++) {
    const flip = c % 5 === 3;
    shards.push(shard({ sha: sha(c), runId: 100 + c, attempt: 1, tests: { t: flip ? 'F' : 'P', b: c >= 15 ? 'F' : 'P', ok: 'P' } }));
    if (flip || c >= 15) shards.push(shard({ sha: sha(c), runId: 100 + c, attempt: 2, tests: { t: 'P', b: c >= 15 ? 'F' : 'P', ok: 'P' } }));
  }
  const now = new Date(Date.UTC(2026, 10, 4));
  const stats = buildTestStats(shards, { now, minRuns: 5 });
  const get = (n: string) => stats.find((s) => s.name === n)!;

  it('counts only same-commit evidence in the flake rate', () => {
    const t = get('t');
    expect(t.flipCommits).toBe(4);
    expect(t.flakeRate.k).toBe(4);
    expect(t.flakeRate.shown).toBe(true);
    expect(t.flakeRate.explanation).toMatch(/4 failure\(s\) in \d+ executions/);
    const b = get('b');
    expect(b.brokenCommits).toBe(6);
    expect(b.flakeRate.k).toBe(0); // broken commits never count as flakiness
    expect(b.flipCommits).toBe(0);
  });

  it('tracks impact, first/last failure and ranks the flaky test first', () => {
    const t = get('t');
    expect(t.impact.blockedAttempts).toBe(4);
    expect(t.impact.ciMinutesLost).toBeGreaterThan(0);
    expect(t.firstFailure!.sha).toBe(sha(3));
    expect(t.lastFailure!.sha).toBe(sha(18));
    expect(stats[0]!.name).toBe('t');
    expect(get('ok').impact.severity).toBe(0);
  });

  it('breaks down by branch, os and matrix', () => {
    expect(get('t').breakdown.branch.main!.failures).toBe(4);
    expect(get('t').breakdown.os.Linux!.executions).toBe(get('t').executions);
    expect(get('t').breakdown.matrix['(none)']).toBeDefined();
  });

  it('overview counts', () => {
    const o = repoOverview(shards, stats, { now });
    expect(o.tracked).toBe(3);
    expect(o.broken).toBe(1);
    expect(o.flaky).toBe(1);
    expect(o.healthy).toBe(1);
    expect(o.topTimeWasters[0]!.name).toBe('t');
    expect(o.commits).toBe(20);
  });
});

describe('change points', () => {
  const mk = (bits: string) => [...bits].map((b, i) => ({ failed: b === '1', runId: String(i), runAttempt: 1, sha: sha(i), recordedAt: new Date(i * 1000).toISOString() }));
  it('finds "became flaky"', () => {
    const cp = detectChangePoint(mk('0000000000000000' + '1010011010110101'), 5, 4)!;
    expect(cp.kind).toBe('became-flaky');
    expect(Number(cp.at.runId)).toBeGreaterThanOrEqual(14);
    expect(Number(cp.at.runId)).toBeLessThanOrEqual(18);
  });
  it('finds "recovered"', () => expect(detectChangePoint(mk('1101101011' + '0000000000000000'), 5, 4)!.kind).toBe('recovered'));
  it('ignores noise without a regime change', () => expect(detectChangePoint(mk('0001000000010000000001000000'), 5, 4)).toBeUndefined());
});

describe('simulation study', () => {
  it('same-commit detection has no false positives and finds most flaky tests', () => {
    const m = evaluate(simulate({ seed: 7, tests: 60, flakyFraction: 0.2, flakeRates: [0.05, 0.1, 0.3], brokenFraction: 0.1, commits: 40, maxRetries: 2 }));
    expect(m.detector.falsePositives).toBe(0);
    expect(m.detector.brokenCalledFlaky).toBe(0);
    expect(m.detector.recall).toBeGreaterThan(0.7);
    expect(m.sweep[0]!.precision).toBe(1);
  });
});
