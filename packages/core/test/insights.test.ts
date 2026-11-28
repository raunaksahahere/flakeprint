import { describe, expect, it } from 'vitest';
import { analyze, buildTestStats, capsulePath, categorize, compareExecutions, evidenceCapsule, flakeDebt, recommend, recoveryVerified, testHealth } from '../src/index.ts';
import { SHA_A, shard } from './helpers.ts';

const sha = (i: number) => i.toString(16).padStart(40, '0');

describe('pattern categories', () => {
  it.each([
    ['Timeout of 2000ms exceeded', 'timeout'],
    ['connect ECONNREFUSED 127.0.0.1:5432', 'network'],
    ['listen EADDRINUSE: address already in use :::3000', 'race-condition'],
    ['element is detached from the DOM', 'race-condition'],
    ['seed 42 produced unexpected order', 'randomness'],
    ['Error in beforeAll hook', 'setup'],
    ['The runner has received a shutdown signal', 'infrastructure'],
    ['expected 1 to be 2', 'assertion'],
    ['webhook not received within 500ms (attempt 1)', 'timeout'],
    ['weird', 'unknown'],
  ])('%s → %s', (msg, cat) => expect(categorize(msg)).toBe(cat));
});

describe('reviewer assistant', () => {
  const build = (failEvery: number, commits = 30, msg = 'expected 1 to be 2') => {
    const shards = [];
    for (let c = 1; c <= commits; c++) {
      const f = c % failEvery === 0;
      shards.push(shard({ sha: sha(c), runId: c, attempt: 1, tests: { t: f ? 'F' : 'P' }, failMsg: msg }));
      if (f) shards.push(shard({ sha: sha(c), runId: c, attempt: 2, tests: { t: 'P' } }));
    }
    return { shards, s: buildTestStats(shards, { now: new Date(Date.UTC(2026, 10, 4)) })[0]! };
  };
  it('reliably flaky + costly → quarantine review, with reasons and links, never deciding merges', () => {
    const { s } = build(3);
    const a = recommend(s, 'flaky');
    expect(a.recommendation).toBe('quarantine-review');
    expect(a.decidesMerge).toBe(false);
    expect(a.reasons.join(' ')).toMatch(/both failed and passed/);
    expect(a.links.length).toBeGreaterThan(0);
  });
  it('broken → possible regression', () => {
    const shards = [shard({ sha: sha(1), runId: 1, attempt: 1, tests: { t: 'F' } }), shard({ sha: sha(1), runId: 1, attempt: 2, tests: { t: 'F' } })];
    const s = buildTestStats(shards)[0]!;
    expect(recommend(s, testHealth(s)).recommendation).toBe('possible-regression');
  });
  it('one failure without a same-commit pass → insufficient evidence', () => {
    const s = buildTestStats([shard({ sha: sha(1), runId: 1, tests: { t: 'F' } }), shard({ sha: sha(2), runId: 2, tests: { t: 'P' } })])[0]!;
    expect(recommend(s, 'healthy').recommendation).toBe('insufficient-evidence');
  });
  it('network errors → likely environmental', () => {
    expect(recommend(build(3, 30, 'connect ECONNRESET').s, 'flaky').recommendation).toBe('likely-environmental');
  });
  it('recovery needs enough stable evidence', () => {
    const { s } = build(3, 12);
    expect(recoveryVerified(s).verified).toBe(false);
  });
});

describe('evidence capsules, comparison and debt', () => {
  const shards = [shard({ runId: 7, attempt: 1, tests: { t: 'F', other: 'F' } }), shard({ runId: 7, attempt: 2, tests: { t: 'P', other: 'F' } })];
  const report = analyze(shards, { repo: 'acme/app', sha: SHA_A });
  const f = report.findings.find((x) => x.name === 't')!;
  it('capsule id depends only on the evidence', () => {
    const a = evidenceCapsule(report, f);
    const b = evidenceCapsule({ ...report, generatedAt: '2030-01-01T00:00:00Z' }, f);
    expect(a.id).toBe(b.id);
    expect(a.id).toMatch(/^cap_[0-9a-f]{16}$/);
    expect(a.executions).toHaveLength(2);
    expect(a.comparisonMethod).toBe('same-commit-same-settings');
    expect(capsulePath(a)).toMatch(new RegExp(`^capsules/${f.idHash}/${SHA_A.slice(0, 12)}-cap_`));
  });
  it('compares failed and passed attempts', () => {
    const c = compareExecutions(shards, f.testId, { runId: '7', runAttempt: 1, jobKey: shards[0]!.attempt.jobKey }, { runId: '7', runAttempt: 2, jobKey: shards[1]!.attempt.jobKey })!;
    expect(c.sameCommit).toBe(true);
    expect(c.sameSettings).toBe(true);
    expect(c.coFailures).toEqual([expect.stringContaining('other')]);
    expect(c.differences.map((d) => d.field)).toContain('recorded at');
  });
  it('flake debt by owner', () => {
    const stats = buildTestStats(shards);
    const d = flakeDebt(stats, (s) => (s.flipCommits ? 'flaky' : 'healthy'), { owners: () => ['@acme/qa'] });
    expect(d.totalTests).toBe(1);
    expect(d.byOwner[0]!.owner).toBe('@acme/qa');
  });
});
