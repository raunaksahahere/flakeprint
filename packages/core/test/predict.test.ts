import { describe, expect, it } from 'vitest';
import { buildTestStats, predictFlakeRisk } from '../src/index.ts';
import { shard } from './helpers.ts';

describe('flake risk', () => {
  it('combines posterior rates', () => {
    const shards: ReturnType<typeof shard>[] = [];
    for (let c = 1; c <= 20; c++) {
      const sha = c.toString(16).padStart(40, '0');
      shards.push(shard({ sha, runId: c, attempt: 1, tests: { a: c % 4 === 0 ? 'F' : 'P', b: c % 5 === 0 ? 'F' : 'P', ok: 'P' } }));
      if (c % 4 === 0 || c % 5 === 0) shards.push(shard({ sha, runId: c, attempt: 2, tests: { a: 'P', b: 'P', ok: 'P' } }));
    }
    const r = predictFlakeRisk(buildTestStats(shards));
    expect(r.contributors.map((c) => c.name).sort()).toEqual(['a', 'b']);
    const [x, y] = r.contributors.map((c) => c.rate);
    expect(r.probability).toBeCloseTo(1 - (1 - x!) * (1 - y!), 10);
    expect(r.explanation).toMatch(/chance that a run fails/);
    expect(predictFlakeRisk([]).probability).toBe(0);
  });
});
