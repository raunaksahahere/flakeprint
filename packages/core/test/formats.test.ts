import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildResults, detectFormat, parseReport } from '../src/index.ts';

const fx = (f: string) => readFileSync(join(import.meta.dirname, 'fixtures', f), 'utf8');
const summary = (f: string) => {
  const r = parseReport(fx(f), f);
  return { format: r.format, cases: r.cases.map((c) => `${c.classname}|${c.name}|${c.outcome}`), r };
};

describe('native formats', () => {
  it.each([
    ['ctrf.json', 'ctrf', ['math|adds|passed', 'math|divides|failed', '|retries|passed']],
    ['go-test.json', 'go-json', ['example.com/shop|TestCart|passed', 'example.com/shop|TestPay/visa|failed', 'example.com/shop|TestCrash|error']],
    ['run.trx', 'trx', ['Shop.Tests.MathTests|Adds|passed', 'Shop.Tests.MathTests|Divides|failed']],
    ['nunit3.xml', 'nunit', ['Shop.Tests.MathTests|Adds|passed', 'Shop.Tests.MathTests|Divides|failed', 'Shop.Tests.MathTests|Later|skipped']],
    ['xunit.xml', 'xunit', ['Shop.Tests.MathTests|Adds|passed', 'Shop.Tests.MathTests|Divides|failed', 'Shop.Tests.MathTests|Skip|skipped']],
    ['testng-results.xml', 'testng', ['shop.MathTest|adds|passed', 'shop.MathTest|divides|failed']],
    ['cucumber.json', 'cucumber', ['Cart|Add item|passed', 'Cart|Checkout|failed']],
    ['robot-output.xml', 'robot', ['Shop|Login Works|passed', 'Shop|Checkout Works|failed']],
    ['mocha.json', 'mocha-json', ['math|adds|passed', 'math|divides|failed']],
    ['pytest.xml', 'junit', undefined],
  ] as const)('%s → %s', (file, format, cases) => {
    const s = summary(file);
    expect(s.format).toBe(format);
    if (cases) expect(s.cases).toEqual(cases);
    // Every format goes through the same identity / redaction / fingerprint pipeline.
    const results = buildResults([s.r]);
    expect(results.length).toBe(s.r.cases.length);
    for (const r of results.filter((x) => x.outcome === 'failed')) expect(r.fingerprint).toMatch(/^fp_/);
  });

  it('details: durations, messages, files, in-run retries', () => {
    const go = parseReport(fx('go-test.json')).cases.find((c) => c.name === 'TestPay/visa')!;
    expect(go).toMatchObject({ durationMs: 2500, file: 'pay_test.go', line: 31 });
    expect(go.message).toContain('timeout waiting for webhook');
    expect(parseReport(fx('run.trx')).cases[1]!.durationMs).toBe(1500);
    expect(parseReport(fx('robot-output.xml')).cases[1]).toMatchObject({ durationMs: 2000, message: 'Element not visible after 2s' });
    expect(parseReport(fx('cucumber.json')).cases[1]).toMatchObject({ durationMs: 2, file: 'features/cart.feature', message: 'Timeout waiting for payment' });
    expect(parseReport(fx('ctrf.json')).cases[2]!.reruns).toEqual([{ kind: 'flaky', outcome: 'failed' }]);
    expect(parseReport(fx('testng-results.xml')).cases).toHaveLength(2); // config methods ignored
  });

  it('detects unknown JSON as nothing', () => expect(detectFormat('{"a":1}')).toBeUndefined());
});
