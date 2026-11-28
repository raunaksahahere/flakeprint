import { describe, expect, it } from 'vitest';
import { applyDeletion, applyRenames, decodeSnapshot, detectRenames, encodeSnapshot, planCompaction, similarity } from '../src/index.ts';
import { shard } from './helpers.ts';

const sha = (i: number) => i.toString(16).padStart(40, '0');

describe('snapshots', () => {
  it('round-trips and dedupes', () => {
    const a = shard({ runId: 1, tests: { x: 'P' } });
    const b = shard({ runId: 2, tests: { x: 'F', y: 'P' } });
    const back = decodeSnapshot(encodeSnapshot([b, a, a]));
    expect(back.map((s) => s.attempt.runId)).toEqual(['1', '2']);
    expect(back[1]!.results).toHaveLength(2);
  });

  it('plans only finished months (with grace) and expires past retention', () => {
    const paths = [
      'runs/2026/09/' + sha(1) + '/1-1-j_ab.ndjson.gz',
      'runs/2026/10/' + sha(2) + '/2-1-j_ab.ndjson.gz',
      'runs/2026/11/' + sha(3) + '/3-1-j_ab.ndjson.gz',
      'snapshots/2026/08.ndjson.gz',
      'README.md',
    ];
    const p = planCompaction(paths, new Date('2026-11-02T00:00:00Z'), { graceDays: 3, retentionDays: 60 });
    expect([...p.compact.keys()]).toEqual(['snapshots/2026/09.ndjson.gz']); // October ended < 3 days ago
    expect(p.expire).toEqual(['snapshots/2026/08.ndjson.gz']);
  });

  it('deletes by test wildcard, run and commit', () => {
    const s = [shard({ runId: 1, tests: { a: 'P', secret: 'P' } }), shard({ runId: 2, tests: { a: 'P' } }), shard({ sha: sha(9), runId: 3, tests: { a: 'P' } })];
    const r = applyDeletion(s, { tests: ['*::secret'], runs: ['2'], shas: [sha(9)] });
    expect(r.shards).toHaveLength(1);
    expect(r.shards[0]!.results.map((x) => x.name)).toEqual(['a']);
    expect(r.removedAttempts).toBe(2);
    expect(r.removedResults).toBe(3);
  });
});

describe('rename heuristics', () => {
  it('similarity', () => {
    expect(similarity('adds two numbers', 'adds two numbers')).toBe(1);
    expect(similarity('adds two numbers', 'adds 2 numbers')).toBeGreaterThan(0.8);
    expect(similarity('abc', 'xyz')).toBe(0);
  });

  it('follows a renamed test and lets history carry over', () => {
    const shards = [
      shard({ sha: sha(1), runId: 1, tests: { 'checkout total': 'F', other: 'P' } }),
      shard({ sha: sha(2), runId: 2, tests: { 'checkout totals': 'P', other: 'P' } }),
    ];
    const r = detectRenames(shards);
    expect(r).toEqual([expect.objectContaining({ from: 't.test.ts::suite::checkout total', to: 't.test.ts::suite::checkout totals', reason: 'renamed-test' })]);
    const after = applyRenames(shards, r);
    expect(after[0]!.results.find((x) => x.name === 'checkout totals')).toBeDefined();
    expect(after[0]!.results[0]!.idHash).toBe(shards[1]!.results[0]!.idHash);
  });

  it('skips unrelated additions and ambiguous matches', () => {
    const shards = [
      shard({ sha: sha(1), runId: 1, tests: { alpha: 'P' } }),
      shard({ sha: sha(2), runId: 2, tests: { zzzz: 'P' } }),
    ];
    expect(detectRenames(shards)).toEqual([]);
  });
});
