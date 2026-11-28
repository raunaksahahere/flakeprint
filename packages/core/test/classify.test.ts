import { describe, expect, it } from 'vitest';
import { analyze, decodeShard, encodeShard, parseShardPath, shardPath } from '../src/index.ts';
import type { Finding } from '../src/index.ts';
import { SHA_A, SHA_B, SHA_C, shard } from './helpers.ts';

const target = { repo: 'acme/app', sha: SHA_A };
const find = (fs: Finding[], name: string) => fs.find((f) => f.name === name);

describe('same-commit flip detection', () => {
  it.each([
    ['FAIL→PASS', ['F', 'P']],
    ['PASS→FAIL', ['P', 'F']],
    ['FAIL→PASS→FAIL', ['F', 'P', 'F']],
    ['PASS→FAIL→PASS', ['P', 'F', 'P']],
  ] as const)('%s on re-run attempts is confirmed flaky', (pattern, seq) => {
    const shards = seq.map((o, i) => shard({ runId: 100, attempt: i + 1, tests: { flaky: o, ok: 'P' } }));
    const r = analyze(shards, target);
    const f = find(r.findings, 'flaky')!;
    expect(f.state).toBe('confirmed-flaky');
    expect(f.pattern).toBe(pattern);
    expect(f.confidence).toBe('high');
    expect(f.evidence.map((e) => e.relation)).toEqual(seq.map((_, i) => (i === 0 ? 'first' : 'retry')));
    expect(r.counts.healthy).toBe(1);
    expect(find(r.findings, 'ok')).toBeUndefined();
  });

  it('carries the exact links of both attempts', () => {
    const r = analyze([shard({ runId: 7, attempt: 1, tests: { t: 'F' } }), shard({ runId: 7, attempt: 2, tests: { t: 'P' } })], target);
    const f = r.findings[0]!;
    expect(f.evidence.map((e) => e.links.attempt)).toEqual([
      'https://github.com/acme/app/actions/runs/7/attempts/1',
      'https://github.com/acme/app/actions/runs/7/attempts/2',
    ]);
    expect(f.evidence[0]!.links.job).toBe('https://github.com/acme/app/actions/runs/7/job/71');
    expect(f.explanation).toContain('run 7 attempt 1');
    expect(f.explanation).toContain('re-run attempt of the same workflow run');
  });

  it('a different workflow run on the same commit is an independent execution', () => {
    const r = analyze([shard({ runId: 7, tests: { t: 'F' } }), shard({ runId: 9, tests: { t: 'P' } })], target);
    expect(r.findings[0]!.state).toBe('confirmed-flaky');
    expect(r.findings[0]!.evidence.map((e) => e.relation)).toEqual(['first', 'independent']);
    expect(r.findings[0]!.explanation).toContain('independent workflow run');
  });

  it('never compares different settings (e.g. Linux fail vs Windows pass)', () => {
    const r = analyze(
      [shard({ runId: 1, tests: { t: 'F' }, settings: { os: 'Linux' } }), shard({ runId: 1, tests: { t: 'P' }, settings: { os: 'Windows' } })],
      target,
    );
    expect(r.findings).toHaveLength(1);
    const f = r.findings[0]!;
    expect(f.state).toBe('new-failure');
    expect(f.otherSettings).toEqual([{ settingsKey: expect.stringMatching(/^s_/), outcomes: 'PASS' }]);
  });

  it('never compares different commits as flaky', () => {
    const r = analyze([shard({ sha: SHA_B, runId: 1, tests: { t: 'P' } }), shard({ sha: SHA_A, runId: 2, tests: { t: 'F' } })], target);
    expect(r.findings[0]!.state).toBe('new-failure');
    expect(r.findings[0]!.explanation).toContain('No earlier failure recorded');
  });

  it('matrix values are part of the settings', () => {
    const r = analyze(
      [shard({ runId: 1, tests: { t: 'F' }, settings: { matrix: { node: 22 } } }), shard({ runId: 1, tests: { t: 'P' }, settings: { matrix: { node: 24 } } })],
      target,
    );
    expect(r.findings[0]!.state).toBe('new-failure');
  });
});

describe('broken control vs new failure', () => {
  it('fails in every attempt on the same commit → broken, not flaky', () => {
    const r = analyze([1, 2, 3].map((a) => shard({ runId: 5, attempt: a, tests: { control: 'F' } })), target);
    const f = r.findings[0]!;
    expect(f.state).toBe('broken');
    expect(f.pattern).toBe('FAIL→FAIL→FAIL');
    expect(f.fingerprints).toHaveLength(1);
    expect(f.fingerprintChanged).toBe(false);
  });

  it('first-time single failure → new failure', () => {
    const r = analyze([shard({ runId: 5, tests: { t: 'F' } })], target);
    expect(r.findings[0]!.state).toBe('new-failure');
    expect(r.counts['new-failure']).toBe(1);
  });

  it('single failure after failures on earlier commits → broken (medium) with earlier evidence', () => {
    const r = analyze([shard({ sha: SHA_B, runId: 1, tests: { t: 'F' } }), shard({ runId: 2, tests: { t: 'F' } })], target);
    const f = r.findings[0]!;
    expect(f.state).toBe('broken');
    expect(f.confidence).toBe('medium');
    expect(f.evidence.map((e) => e.sha)).toEqual([SHA_B, SHA_A]);
  });

  it('flags a changed error fingerprint', () => {
    const r = analyze([shard({ runId: 5, attempt: 1, tests: { t: 'F' }, failMsg: 'boom' }), shard({ runId: 5, attempt: 2, tests: { t: 'F' }, failMsg: 'different crash' })], target);
    expect(r.findings[0]!.state).toBe('broken');
    expect(r.findings[0]!.fingerprintChanged).toBe(true);
    expect(r.findings[0]!.fingerprints).toHaveLength(2);
  });
});

describe('suspected flaky, recovering, missing, skipped, duplicates', () => {
  it('in-report framework rerun pass → suspected flaky only', () => {
    const s = shard({ runId: 1, tests: { t: 'P' } });
    s.results[0]!.reruns = [{ kind: 'flaky', outcome: 'failed', fingerprint: 'fp_x' }];
    const f = analyze([s], target).findings[0]!;
    expect(f.state).toBe('suspected-flaky');
    expect(f.confidence).toBe('medium');
  });

  it('passing after earlier failures → recovering until enough passes', () => {
    const history = [shard({ sha: SHA_C, runId: 1, tests: { t: 'F' } }), shard({ sha: SHA_B, runId: 2, tests: { t: 'P' } })];
    const r = analyze([...history, shard({ runId: 3, tests: { t: 'P' } })], target, { recoveryRuns: 3 });
    expect(r.findings[0]!.state).toBe('recovering');
    expect(r.findings[0]!.history).toEqual({ priorFailures: 1, priorPasses: 1, consecutivePassesSinceFailure: 2 });
    const healed = analyze([...history, shard({ runId: 3, tests: { t: 'P' } }), shard({ runId: 3, attempt: 2, tests: { t: 'P' } })], target, { recoveryRuns: 3 });
    expect(healed.findings).toHaveLength(0);
    expect(healed.counts.healthy).toBe(1);
  });

  it('records attempts whose report is missing the test', () => {
    const r = analyze([shard({ runId: 1, attempt: 1, tests: { t: 'F', u: 'P' } }), shard({ runId: 1, attempt: 2, tests: { t: '-', u: 'P' } })], target);
    const f = r.findings[0]!;
    expect(f.state).toBe('new-failure');
    expect(f.missingIn).toEqual([{ runId: '1', runAttempt: 2 }]);
    expect(f.evidence[1]!.outcome).toBe('missing');
  });

  it('skips are ignored for the verdict', () => {
    const r = analyze([shard({ runId: 1, attempt: 1, tests: { t: 'S' } }), shard({ runId: 1, attempt: 2, tests: { t: 'P' } })], target);
    expect(r.findings).toHaveLength(0);
  });

  it('duplicate shards (same run, attempt, job) are counted once', () => {
    const a = shard({ runId: 1, tests: { t: 'F' } });
    const r = analyze([a, a, structuredClone(a)], target);
    expect(r.counts.executions).toBe(1);
    expect(r.findings[0]!.state).toBe('new-failure');
  });

  it('ignores other repositories', () => {
    const r = analyze([shard({ runId: 1, tests: { t: 'F' } }), shard({ runId: 1, attempt: 2, tests: { t: 'P' }, repo: 'evil/fork' })], target);
    expect(r.findings[0]!.state).toBe('new-failure');
  });
});

describe('report shape and clusters', () => {
  it('deterministic demo: flaky test + broken control', () => {
    const shards = [
      shard({ runId: 42, attempt: 1, tests: { 'demo flaky': 'F', 'demo control': 'F', 'demo stable': 'P' } }),
      shard({ runId: 42, attempt: 2, tests: { 'demo flaky': 'P', 'demo control': 'F', 'demo stable': 'P' } }),
    ];
    const r = analyze(shards, target, {}, new Date('2026-11-27T00:00:00Z'));
    expect(r.findings.map((f) => [f.name, f.state])).toEqual([
      ['demo flaky', 'confirmed-flaky'],
      ['demo control', 'broken'],
    ]);
    expect(r.counts).toMatchObject({ tests: 3, executions: 2, healthy: 1, 'confirmed-flaky': 1, broken: 1 });
    expect(r.inputs).toHaveLength(2);
    expect(r.clusters[0]!.occurrences).toBe(3);
    expect(r.clusters[0]!.tests).toHaveLength(2);
    expect(r.generatedAt).toBe('2026-11-27T00:00:00.000Z');
  });
});

describe('shards', () => {
  it('round-trips and is deterministic', () => {
    const s = shard({ runId: 12345, attempt: 2, tests: { a: 'F', b: 'P' } });
    const buf = encodeShard(s);
    expect(decodeShard(buf)).toEqual(s);
    expect(encodeShard(s).equals(buf)).toBe(true);
  });

  it('path is unique per run/attempt/job and parseable', () => {
    const s = shard({ runId: 12345, attempt: 2, tests: {} });
    const p = shardPath(s.attempt);
    expect(p).toMatch(/^runs\/2026\/11\/a{40}\/12345-2-j_[0-9a-f]{10}\.ndjson\.gz$/);
    expect(parseShardPath(p)).toEqual({ sha: SHA_A, runId: '12345', runAttempt: 2, jobKey: s.attempt.jobKey });
  });

  it('rejects path-traversal-shaped values', () => {
    const s = shard({ runId: 1, tests: {} });
    expect(() => shardPath({ ...s.attempt, sha: '../../etc' })).toThrow();
    expect(() => shardPath({ ...s.attempt, runId: '1/../2' })).toThrow();
  });
});
