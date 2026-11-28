import { describe, expect, it } from 'vitest';
import { DEFAULT_RETRY_POLICY, analyze, buildResults, buildTestStats, caseKey, mergeRetries, parseJUnitXml, planRetries, rerunArgv, retryAccounting, toJUnitXml } from '../src/index.ts';
import { SHA_A, junit, shard } from './helpers.ts';

const sha = (i: number) => i.toString(16).padStart(40, '0');
const report = (tests: Parameters<typeof junit>[0], msg?: string) => parseJUnitXml(junit(tests, msg), 'junit.xml');

describe('smart retry', () => {
  it('plans retries, skips deterministic failures and mass failures', () => {
    const history = buildTestStats([1, 2, 3].map((i) => shard({ sha: sha(i), runId: i, tests: { det: 'F', fl: 'P' } })));
    const orig = report({ det: 'F', fl: 'F', ok: 'P' });
    const results = buildResults([orig]);
    const failed = orig.cases.map((c, i) => ({ c, r: results[i]! })).filter((x) => x.r.outcome === 'failed').map((x) => ({ key: caseKey(x.c), case: x.c, fingerprint: x.r.fingerprint!, testId: x.r.testId }));
    const plan = planRetries(failed, DEFAULT_RETRY_POLICY, history);
    expect(plan.retry.map((f) => f.case.name)).toEqual(['fl']);
    expect(plan.skip[0]!.reason).toMatch(/^deterministic/);
    expect(planRetries(failed, { ...DEFAULT_RETRY_POLICY, maxFailedTests: 1 }).retry).toEqual([]);
    expect(planRetries(failed, { ...DEFAULT_RETRY_POLICY, enabled: false }).skip).toHaveLength(2);
  });

  it('keeps the original failure: recovered tests become suspected flaky, never silently green', () => {
    const orig = report({ fl: 'F', still: 'F', ok: 'P' });
    const r1 = { report: report({ fl: 'F', still: 'F' }), durationMs: 1000 };
    const r2 = { report: report({ fl: 'P', still: 'F' }), durationMs: 900 };
    const merged = mergeRetries(orig, [r1, r2]);
    expect(merged.recovered).toHaveLength(1);
    expect(merged.stillFailing).toHaveLength(1);
    const fl = merged.report.cases.find((c) => c.name === 'fl')!;
    expect(fl.outcome).toBe('passed');
    expect(fl.reruns.map((r) => r.kind)).toEqual(['flaky', 'flaky']);
    expect(fl.properties['flakeprint.retry.original']).toBe('failed');

    // Round-trip through JUnit XML and the real analyzer.
    const xml = toJUnitXml(merged.report);
    expect(xml).toContain('<flakyFailure');
    const reparsed = parseJUnitXml(xml, 'junit.xml');
    const s = { ...shard({ runId: 1, tests: {} }), results: buildResults([reparsed]) };
    const a = analyze([s], { repo: 'acme/app', sha: SHA_A });
    expect(a.findings.find((f) => f.name === 'fl')!.state).toBe('suspected-flaky');
    expect(a.findings.find((f) => f.name === 'still')!.state).toBe('new-failure');

    const acc = retryAccounting({ retry: [{} as never, {} as never], skip: [] }, merged, [r1, r2]);
    expect(acc).toMatchObject({ retried: 2, recovered: 1, stillFailing: 1, retryMs: 1900 });
  });

  it('builds rerun commands per framework', () => {
    const cases = report({ 'adds (1+1)': 'F' }).cases;
    expect(rerunArgv('vitest', cases, 'r.xml').argv).toEqual(['npx', 'vitest', 'run', 't.test.ts', '-t', 'adds \\(1\\+1\\)', '--reporter=junit', '--outputFile.junit=r.xml']);
    expect(rerunArgv('go', cases, 'r.xml').argv).toContain('^(adds \\(1\\+1\\))$');
    expect(rerunArgv('jest', cases, 'r.xml').env).toEqual({ JEST_JUNIT_OUTPUT_FILE: 'r.xml' });
    expect(rerunArgv('custom', cases, 'r.xml', 'run {names} > {report}').argv[2]).toBe("run 'adds (1+1)' > 'r.xml'");
    expect(() => rerunArgv('custom', cases, 'r.xml')).toThrow();
  });
});
