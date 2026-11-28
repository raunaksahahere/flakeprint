import { describe, expect, it } from 'vitest';
import { beforeAfter, compareBy, lineDiff, periodKey, periodSeries, toCsv } from '../src/index.ts';
import { shard } from './helpers.ts';

const sha = (i: number) => i.toString(16).padStart(40, '0');

describe('analytics', () => {
  const shards = [
    shard({ sha: sha(1), runId: 1, attempt: 1, tests: { a: 'F', b: 'P' } }),
    shard({ sha: sha(1), runId: 1, attempt: 2, tests: { a: 'P', b: 'P' } }),
    shard({ sha: sha(2), runId: 2, attempt: 1, tests: { a: 'P', b: 'F' }, settings: { os: 'Windows' } }),
  ];
  it('period keys', () => {
    expect(periodKey('2026-11-28T10:00:00Z', 'day')).toBe('2026-11-28');
    expect(periodKey('2026-11-28T10:00:00Z', 'week')).toBe('W 2026-11-23');
    expect(periodKey('2026-11-28T10:00:00Z', 'month')).toBe('2026-11');
  });
  it('separates flaky failures and counts re-run cost', () => {
    const rows = periodSeries(shards, 'month');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ attempts: 3, executions: 6, failures: 2, flakyFailures: 1, flakyTests: 1 });
    expect(rows[0]!.ciMinutesLost).toBeGreaterThanOrEqual(0);
  });
  it('compares environments', () => {
    const os = compareBy(shards, 'os');
    expect(os.map((r) => r.key).sort()).toEqual(['Linux/X64', 'Windows/X64']);
    expect(os.find((r) => r.key === 'Linux/X64')!.flakyFailures).toBe(1);
  });
  it('before / after a fix', () => {
    const split = shards[2]!.attempt.recordedAt;
    const r = beforeAfter(shards, split, shards[0]!.results[0]!.testId);
    expect(r.before.flakyFailures).toBe(1);
    expect(r.after.failures).toBe(0);
  });
  it('csv escapes and blocks formula injection', () => {
    expect(toCsv([{ a: 'x,y', b: '=HYPERLINK("evil")', c: 3 }])).toBe('a,b,c\n"x,y","\'=HYPERLINK(""evil"")",3\n');
  });
  it('line diff', () => {
    expect(lineDiff('a\nb\nc', 'a\nX\nc')).toEqual([
      { op: ' ', line: 'a' },
      { op: '-', line: 'b' },
      { op: '+', line: 'X' },
      { op: ' ', line: 'c' },
    ]);
  });
});
