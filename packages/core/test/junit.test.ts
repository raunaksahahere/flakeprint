import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildResults, parseJUnitXml } from '../src/index.ts';

const fx = (f: string) => readFileSync(join(import.meta.dirname, 'fixtures', f), 'utf8');

describe('parseJUnitXml', () => {
  it('pytest: outcomes, params, file, line, entities', () => {
    const r = parseJUnitXml(fx('pytest.xml'), 'pytest.xml');
    expect(r.cases.map((c) => c.outcome)).toEqual(['passed', 'failed', 'error', 'skipped', 'passed']);
    const failed = r.cases[1]!;
    expect(failed.name).toBe('test_add[2-2-5]');
    expect(failed.file).toBe('tests/test_math.py');
    expect(failed.line).toBe(10);
    expect(failed.message).toBe('assert 4 == 5\n +  where 4 = add(2, 2)'); // &#10; decoded
    expect(failed.details).toContain('> ');
    expect(r.cases[2]!.message).toContain('Connection refused');
    expect(r.cases[0]!.durationMs).toBe(1);
    expect(r.cases[2]!.durationMs).toBe(1500);
  });

  it('jest-junit: failure text without message attribute becomes message', () => {
    const r = parseJUnitXml(fx('jest-junit.xml'));
    expect(r.cases).toHaveLength(3);
    expect(r.cases[1]!.outcome).toBe('failed');
    expect(r.cases[1]!.message).toBe('Error: expect(received).toBe(expected) // Object.is equality');
    expect(r.cases[0]!.suitePath).toEqual(['Cart']);
  });

  it('vitest: decodes &gt; in names', () => {
    const r = parseJUnitXml(fx('vitest.xml'));
    expect(r.cases.map((c) => c.name)).toEqual(['slugify > handles spaces', 'slugify > handles unicode']);
    expect(r.cases[1]!.failureType).toBe('AssertionError');
  });

  it('go-junit-report: subtests and properties do not break parsing', () => {
    const r = parseJUnitXml(fx('go-junit-report.xml'));
    expect(r.cases.map((c) => c.name)).toEqual(['TestPut', 'TestPut/overwrite', 'TestRace']);
    expect(r.cases[2]!.details).toContain('store_test.go:41');
  });

  it('surefire: flakyFailure and rerunFailure are kept as in-report reruns', () => {
    const r = parseJUnitXml(fx('surefire.xml'));
    const flaky = r.cases.find((c) => c.name === 'retriesPayment')!;
    expect(flaky.outcome).toBe('passed');
    expect(flaky.reruns).toEqual([expect.objectContaining({ kind: 'flaky', outcome: 'failed' })]);
    expect(flaky.reruns[0]!.details).toContain('OrderServiceTest.java:44');
    const broken = r.cases.find((c) => c.name === 'cancelsOrder')!;
    expect(broken.outcome).toBe('failed');
    expect(broken.details).toContain('Order 42 not cancelled'); // CDATA
    expect(broken.reruns[0]!.kind).toBe('rerun');
  });

  it('playwright: same test in two projects keeps the suite hostname', () => {
    const r = parseJUnitXml(fx('playwright.xml'));
    expect(r.cases).toHaveLength(4);
    expect(r.cases.map((c) => c.suiteHostname)).toEqual(['chromium', 'chromium', 'firefox', 'firefox']);
  });

  it('bare <testsuite> root, nested suites, odd numbers, nameless testcase warning', () => {
    const r = parseJUnitXml(fx('generic-bare.xml'));
    expect(r.cases).toHaveLength(2);
    const spaced = r.cases.find((c) => c.name.includes('spaced'))!;
    expect(spaced.suitePath).toEqual(['outer', 'inner & nested']);
    expect(spaced.durationMs).toBe(1250500);
    expect(r.warnings).toHaveLength(1);
  });

  it('rejects malformed XML and non-JUnit documents with a clear error', () => {
    expect(() => parseJUnitXml(fx('malformed.xml'), 'malformed.xml')).toThrow(/Invalid JUnit XML in malformed.xml/);
    expect(() => parseJUnitXml(fx('not-junit.xml'), 'not-junit.xml')).toThrow(/Not a JUnit XML report/);
  });
});

describe('buildResults', () => {
  it('redacts secrets before anything is stored', () => {
    const results = buildResults([parseJUnitXml(fx('generic-bare.xml'))]);
    const leak = results.find((r) => r.name === 'secret leak')!;
    const stored = JSON.stringify(leak);
    expect(stored).not.toContain('ghp_abcdefghijklmnopqrstuvwxyz0123456789AB');
    expect(stored).not.toContain('hunter22');
    expect(stored).not.toContain('abcdefghijklmnopqrstuvwxyz.123');
    expect(stored).toContain('[REDACTED]');
  });

  it('assigns unique ids to Playwright projects', () => {
    const results = buildResults([parseJUnitXml(fx('playwright.xml'))]);
    expect(new Set(results.map((r) => r.testId)).size).toBe(4);
    expect(results[1]!.testId).toBe('::login.spec.ts::login › redirects after sign in::[host=chromium]');
  });

  it('fingerprints failures, flags timeouts and network errors', () => {
    const jest = buildResults([parseJUnitXml(fx('jest-junit.xml'))]);
    expect(jest[2]!.timeout).toBe(true);
    expect(jest[2]!.failureKind).toBe('timeout');
    expect(jest[1]!.failureKind).toBe('assertion');
    expect(jest[1]!.fingerprint).toMatch(/^fp_[0-9a-f]{12}$/);
    expect(jest[0]!.fingerprint).toBeUndefined();
    const py = buildResults([parseJUnitXml(fx('pytest.xml'))]);
    expect(py[2]!.failureKind).toBe('network');
    expect(py[4]!.name).toBe('test_repr[<Foo object at 0x?>]');
    expect(py[1]!.params).toBe('[2-2-5]');
  });

  it('surefire in-report reruns get fingerprints', () => {
    const r = buildResults([parseJUnitXml(fx('surefire.xml'))]);
    const flaky = r.find((x) => x.name === 'retriesPayment')!;
    expect(flaky.reruns[0]!.fingerprint).toMatch(/^fp_/);
    const broken = r.find((x) => x.name === 'cancelsOrder')!;
    // "Order 42" vs "Order 43": numbers are stripped, so the rerun has the same fingerprint.
    expect(broken.reruns[0]!.fingerprint).toBe(broken.fingerprint);
  });
});
