import { describe, expect, it } from 'vitest';
import { buildTestStats, entryStatus, evaluateQuarantine, exportQuarantine, modeForBranch, parseQuarantine, proposeEntries, renderQuarantine } from '../src/index.ts';
import { shard } from './helpers.ts';

const yaml = `
version: 1
mode: report
limits: { maxEntries: 3, maxDays: 30 }
branches:
  main: enforce
  "release/*": off
entries:
  - test: "t.test.ts::suite::flaky"
    fingerprint: fp_000000000000
    reason: webhook race
    owner: "@acme/qa"
    approver: "@lead"
    since: 2026-11-20
    expires: 2026-12-10
  - test: "t.test.ts::suite::old*"
    reason: old
    owner: "@a"
    approver: "@b"
    since: 2026-10-01
    expires: 2026-10-20
`;

describe('quarantine file', () => {
  it('parses, validates and applies branch policy', () => {
    const { config, errors } = parseQuarantine(yaml);
    expect(errors).toEqual([]);
    expect(config.entries).toHaveLength(2);
    expect(modeForBranch(config, 'main')).toBe('enforce');
    expect(modeForBranch(config, 'release/1.2')).toBe('off');
    expect(modeForBranch(config, 'feature/x')).toBe('report');
  });
  it('rejects bad entries', () => {
    const { errors } = parseQuarantine(`entries:\n  - test: x\n    reason: r\n    owner: "@a"\n    approver: "@a"\n    since: 2026-01-01\n    expires: 2026-06-01\n  - test: y\n`);
    expect(errors.join('\n')).toMatch(/exceeds limits.maxDays/);
    expect(errors.join('\n')).toMatch(/approver must be a different person/);
    expect(errors.join('\n')).toMatch(/entries\[1\]: missing reason/);
    expect(parseQuarantine('a: [').errors[0]).toMatch(/invalid YAML/);
  });
  it('expiry states', () => {
    const e = parseQuarantine(yaml).config.entries[0]!;
    expect(entryStatus(e, new Date('2026-11-25T00:00:00Z'))).toBe('active');
    expect(entryStatus(e, new Date('2026-12-09T00:00:00Z'))).toBe('expiring');
    expect(entryStatus(e, new Date('2026-12-12T00:00:00Z'))).toBe('expired');
    expect(entryStatus(e, new Date('2026-12-30T00:00:00Z'))).toBe('escalated');
  });
});

describe('evaluation', () => {
  const cfg = parseQuarantine(yaml).config;
  const now = new Date('2026-11-28T00:00:00Z');
  it('covers matching fingerprints only, warns when the fingerprint changes, ignores expired entries', () => {
    const s = shard({ runId: 1, tests: { flaky: 'F', 'old-thing': 'F', other: 'F' } });
    const fp = s.results[0]!.fingerprint!;
    const withFp = { ...cfg, entries: [{ ...cfg.entries[0]!, fingerprint: fp }, cfg.entries[1]!] };
    const ok = evaluateQuarantine(withFp, s.results, { branch: 'main', now });
    expect(ok.mode).toBe('enforce');
    expect(ok.covered.map((c) => c.testId)).toEqual(['t.test.ts::suite::flaky']);
    expect(ok.uncovered.sort()).toEqual(['t.test.ts::suite::old-thing', 't.test.ts::suite::other']);
    expect(ok.expired).toHaveLength(1);
    const changed = evaluateQuarantine(cfg, s.results, { branch: 'main', now });
    expect(changed.covered).toHaveLength(0);
    expect(changed.fingerprintChanged).toEqual([{ testId: 't.test.ts::suite::flaky', expected: 'fp_000000000000', actual: fp }]);
  });
});

describe('proposals and exports', () => {
  it('never proposes a test with a single failure; proposes repeat flakes', () => {
    const shards = [];
    for (let c = 1; c <= 6; c++) {
      const sha = c.toString(16).padStart(40, '0');
      shards.push(shard({ sha, runId: c, attempt: 1, tests: { rep: c % 2 ? 'F' : 'P', once: c === 1 ? 'F' : 'P' } }));
      if (c % 2 || c === 1) shards.push(shard({ sha, runId: c, attempt: 2, tests: { rep: 'P', once: 'P' } }));
    }
    const stats = buildTestStats(shards);
    const p = proposeEntries(stats, { ...parseQuarantine('').config }, { now: new Date('2026-11-28T00:00:00Z'), owners: () => ['@acme/qa'] });
    expect(p.map((e) => e.test)).toEqual(['t.test.ts::suite::rep']);
    expect(p[0]!.owner).toBe('@acme/qa');
    expect(p[0]!.expires).toBe('2026-12-12');
    const cfg = parseQuarantine(renderQuarantine({ ...parseQuarantine('').config, entries: p })).config;
    expect(cfg.entries[0]!.test).toBe('t.test.ts::suite::rep');
  });
  it('exports for runners', () => {
    const cfg = parseQuarantine(yaml).config;
    const now = new Date('2026-11-28T00:00:00Z');
    expect(exportQuarantine(cfg, 'go', now)).toBe("-skip '^(flaky)$'\n");
    expect(exportQuarantine(cfg, 'pytest', now)).toBe('t.test.ts::flaky\n');
    expect(JSON.parse(exportQuarantine(cfg, 'json', now))).toHaveLength(1);
  });
});
