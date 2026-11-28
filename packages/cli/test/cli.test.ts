import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';

const CLI = resolve(import.meta.dirname, '../dist/flakeprint.mjs');
const STRESS_DEMO = resolve(import.meta.dirname, '../../../demo/stress');
const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(GITHUB_|GITLAB|CI_|CIRCLE|BUILDKITE|TF_BUILD|BITBUCKET|JENKINS)/.test(k)));

beforeAll(() => {
  execFileSync('node', ['build.mjs'], { cwd: resolve(import.meta.dirname, '..'), stdio: 'ignore' });
});

function repo(): string {
  const d = mkdtempSync(join(tmpdir(), 'fp-cli-'));
  execFileSync('git', ['init', '-q'], { cwd: d });
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init'], { cwd: d });
  execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/acme/shop.git'], { cwd: d });
  return d;
}

function fp(cwd: string, args: string[], env: Record<string, string> = {}) {
  const r = spawnSync('node', [CLI, ...args], { cwd, encoding: 'utf8', env: { ...cleanEnv, ...env } });
  return { code: r.status ?? 1, out: r.stdout, err: r.stderr };
}

const xml = (flaky: 'P' | 'F') => `<testsuites><testsuite name="s">
  <testcase classname="cart" name="adds" file="test/cart.test.js" time="0.01"/>
  <testcase classname="cart" name="webhook" file="test/cart.test.js" time="0.02">${flaky === 'F' ? '<failure message="webhook not received within 500ms"/>' : ''}</testcase>
  <testcase classname="cart" name="discount" file="test/cart.test.js" time="0.01"><failure message="expected 90 to be 80"/></testcase>
</testsuite></testsuites>`;

describe('flakeprint CLI', () => {
  it('record + analyze with local history: same-commit flip → confirmed flaky; preview comment; report', () => {
    const d = repo();
    mkdirSync(join(d, 'reports'));
    writeFileSync(join(d, 'reports/junit.xml'), xml('F'));
    const r1 = fp(d, ['record']);
    expect(r1.code, r1.err).toBe(0);
    expect(r1.out).toMatch(/recorded .*\.flakeprint\/history\/runs\/.*\.ndjson\.gz \(3 tests, local\)/);
    writeFileSync(join(d, 'reports/junit.xml'), xml('P'));
    const a = fp(d, ['analyze', '--json']);
    expect(a.code, a.err).toBe(0);
    const rep = JSON.parse(a.out);
    expect(rep.findings.find((f: { name: string }) => f.name === 'webhook').state).toBe('confirmed-flaky');
    expect(rep.findings.find((f: { name: string }) => f.name === 'discount').state).toBe('broken');
    expect(fp(d, ['preview']).out).toContain('<!-- flakeprint:sticky-comment v1 -->');
    expect(fp(d, ['analyze', '--fail-on', 'regression']).code).toBe(1);
    fp(d, ['record']);
    const json = JSON.parse(fp(d, ['report', '--format', 'json']).out);
    expect(json.find((x: { name: string }) => x.name === 'webhook').flipCommits).toBe(1);
    expect(fp(d, ['report']).out).toContain('Flake rate');
    expect(fp(d, ['report', '--format', 'pdf', '--out', 'r.pdf']).out).toMatch(/wrote r\.pdf \(\d+ tests/);
    expect(readFileSync(join(d, 'r.pdf')).subarray(0, 8).toString('latin1')).toBe('%PDF-1.4');
  });

  it('reads native formats (CTRF) the same way', () => {
    const d = repo();
    writeFileSync(join(d, 'ctrf-report.json'), JSON.stringify({ results: { tests: [{ name: 'a', status: 'failed', duration: 3, message: 'boom' }] } }));
    const r = fp(d, ['analyze', 'ctrf-report.json', '--no-history', '--json']);
    expect(JSON.parse(r.out).findings[0].state).toBe('new-failure');
  });

  it('quarantine add / validate / export', () => {
    const d = repo();
    expect(fp(d, ['quarantine', 'add', 'test/cart.test.js::cart::webhook', '--reason', 'race', '--owner', '@qa', '--approver', '@lead', '--days', '7']).code).toBe(0);
    expect(fp(d, ['quarantine', 'validate']).out).toContain('ok (1 entries)');
    expect(fp(d, ['quarantine', 'export', '--format', 'go']).out).toBe("-skip '^(webhook)$'\n");
    expect(fp(d, ['quarantine', 'add', 'x::y::z', '--reason', 'r', '--owner', '@a', '--approver', '@a']).code).toBe(1); // approver must differ
    expect(fp(d, ['quarantine', 'add', 'x']).code).toBe(64);
  });

  it('retry: re-runs only the failed test, keeps the original failure, exits 0 only when all recovered', () => {
    const d = repo();
    mkdirSync(join(d, 'reports'));
    // A fake test runner: "webhook" fails the first time, passes on rerun; "adds" always passes.
    writeFileSync(join(d, 'runner.sh'), `#!/bin/sh
if [ -f .ran ]; then
  echo '<testsuite name="s"><testcase classname="cart" name="webhook" file="test/cart.test.js" time="0.02"/></testsuite>' > "$1"
  exit 0
fi
touch .ran
echo '<testsuite name="s"><testcase classname="cart" name="adds" file="test/cart.test.js"/><testcase classname="cart" name="webhook" file="test/cart.test.js"><failure message="webhook not received"/></testcase></testsuite>' > reports/junit.xml
exit 1
`);
    const r = fp(d, ['retry', '--framework', 'custom', '--rerun', 'sh runner.sh {report}', '--results', 'reports/*.xml', '--', 'sh', 'runner.sh', 'unused'], {});
    expect(r.code, r.err + r.out).toBe(0);
    expect(r.out).toContain('1 recovered');
    const merged = readFileSync(join(d, 'reports/junit.xml'), 'utf8');
    expect(merged).toContain('<flakyFailure message="webhook not received"');
    expect(existsSync(join(d, '.flakeprint/retry/original'))).toBe(true);
    const summary = JSON.parse(readFileSync(join(d, '.flakeprint/retry/summary.json'), 'utf8'));
    expect(summary).toMatchObject({ retried: 1, recovered: 1, stillFailing: 0 });
    const a = JSON.parse(fp(d, ['analyze', '--no-history', '--json']).out);
    expect(a.findings[0]).toMatchObject({ name: 'webhook', state: 'suspected-flaky' });
  });

  it('stress (local runtime): finds the run-order flake and the timezone-dependent test', () => {
    const d = repo();
    cpSync(STRESS_DEMO, d, { recursive: true });
    const r = fp(d, ['stress', '--runs', '4', '--env', 'TZ=UTC', '--env', 'TZ=Asia/Kolkata', '--runtime', 'local', '--parallel', '4', '--results', 'reports/*.xml', '--record', '--', 'npm', 'test', '--silent']);
    expect(r.code, r.err).toBe(2);
    expect(r.out).toMatch(/Confirmed flaky \(failed and passed in the same environment\): 2/);
    expect(r.out).toMatch(/Environment-dependent.*: 1/);
    expect(r.out).toMatch(/invoice date uses local midnight.*TZ=Asia\/Kolkata\s+TZ=UTC/);
    expect(r.out).toContain('recorded 8 attempt(s)');
  }, 120_000);

  it('doctor, init, config, uninstall guard', () => {
    const d = repo();
    mkdirSync(join(d, '.github/workflows'), { recursive: true });
    writeFileSync(join(d, '.github/workflows/ci.yml'), 'jobs:\n  test:\n    steps:\n      - run: npx vitest run\n');
    writeFileSync(join(d, '.flakeprint.yml'), 'thresholds:\n  brokenMinRuns: 3\n');
    const doc = fp(d, ['doctor', '--offline']);
    expect(doc.out).toContain('Workflow uses Flakeprint');
    expect(doc.out).toContain('.flakeprint.yml');
    expect(fp(d, ['init']).out).toContain('raunaksahahere/flakeprint@v0');
    expect(JSON.parse(fp(d, ['config']).out).thresholds.brokenMinRuns).toBe(3);
    expect(fp(d, ['config', '--docs']).out).toContain('# Configuration');
    const u = fp(d, ['uninstall']);
    expect(u.code).toBe(1);
    expect(u.out).toContain('--yes');
    expect(fp(d, ['nope']).code).toBe(64);
  });
});
