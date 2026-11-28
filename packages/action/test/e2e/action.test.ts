/**
 * End-to-end: runs the *bundled* action (dist/index.js) the way the runner does, against a local
 * bare git remote standing in for GitHub, using the real deterministic demo test suite.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { bareRemote, remoteFiles, tmp } from '../unit/gitfixture.ts';

const ACTION_DIR = resolve(import.meta.dirname, '../..');
const DIST = join(ACTION_DIR, 'dist/index.js');
const DEMO_TEST = resolve(ACTION_DIR, '../../demo/test/demo.test.js');
const SHA = 'c0ffee0000000000000000000000000000000001';

beforeAll(() => {
  execFileSync('node', ['build.mjs'], { cwd: ACTION_DIR, stdio: 'ignore' });
});

interface RunResult {
  code: number;
  stdout: string;
  summary: string;
  outputs: Record<string, string>;
  report: any;
}

/** Run the demo tests for a given attempt into <ws>/reports/junit-demo.xml. Returns the test exit code. */
function runDemoTests(ws: string, attempt: number): number {
  mkdirSync(join(ws, 'test'), { recursive: true });
  mkdirSync(join(ws, 'reports'), { recursive: true });
  copyFileSync(DEMO_TEST, join(ws, 'test/demo.test.js'));
  writeFileSync(join(ws, 'package.json'), '{"type":"module"}');
  const r = spawnSync('node', ['--test', '--test-reporter=junit', '--test-reporter-destination=reports/junit-demo.xml', 'test/demo.test.js'], {
    cwd: ws,
    env: { ...process.env, GITHUB_RUN_ATTEMPT: String(attempt) },
  });
  return r.status ?? 1;
}

function runAction(opts: { ws: string; remote: string; runId?: string; attempt: number; inputs?: Record<string, string>; env?: Record<string, string> }): RunResult {
  const temp = tmp('fp-runner-temp-');
  const summaryFile = join(temp, 'summary.md');
  const outputFile = join(temp, 'output.txt');
  writeFileSync(summaryFile, '');
  writeFileSync(outputFile, '');
  const inputs: Record<string, string> = { results: 'reports/*.xml', token: 'fake-token-for-local-remote', mode: 'both', ...opts.inputs };
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? '',
    HOME: process.env.HOME ?? temp,
    GITHUB_ACTIONS: 'true',
    GITHUB_REPOSITORY: 'acme/shop',
    GITHUB_SHA: SHA,
    GITHUB_REF: 'refs/heads/main',
    GITHUB_EVENT_NAME: 'push',
    GITHUB_RUN_ID: opts.runId ?? '9001',
    GITHUB_RUN_ATTEMPT: String(opts.attempt),
    GITHUB_RUN_NUMBER: '12',
    GITHUB_JOB: 'test',
    GITHUB_WORKFLOW_REF: 'acme/shop/.github/workflows/ci.yml@refs/heads/main',
    GITHUB_SERVER_URL: 'https://github.com',
    GITHUB_WORKSPACE: opts.ws,
    GITHUB_STEP_SUMMARY: summaryFile,
    GITHUB_OUTPUT: outputFile,
    RUNNER_OS: 'Linux',
    RUNNER_ARCH: 'X64',
    RUNNER_TEMP: temp,
    FLAKEPRINT_REMOTE_URL: opts.remote,
    ...opts.env,
  };
  for (const [k, v] of Object.entries(inputs)) env[`INPUT_${k.toUpperCase()}`] = v;
  const r = spawnSync('node', [DIST], { cwd: opts.ws, env, encoding: 'utf8' });
  const outputs: Record<string, string> = {};
  const raw = readFileSync(outputFile, 'utf8');
  // GITHUB_OUTPUT heredoc format: name<<DELIM\nvalue\nDELIM
  for (const m of raw.matchAll(/^([\w-]+)<<(\S+)\n([\s\S]*?)\n\2$/gm)) outputs[m[1]!] = m[3]!;
  const reportPath = outputs['report-path'];
  return {
    code: r.status ?? 1,
    stdout: r.stdout + r.stderr,
    summary: readFileSync(summaryFile, 'utf8'),
    outputs,
    report: reportPath && existsSync(reportPath) ? JSON.parse(readFileSync(reportPath, 'utf8')) : undefined,
  };
}

describe('bundled action, deterministic demo', () => {
  it('attempt 1 → new failures; re-run attempt 2 → confirmed flaky + broken control, links to both attempts, real exit status kept', () => {
    const remote = bareRemote();

    const ws1 = tmp('fp-ws-');
    expect(runDemoTests(ws1, 1)).not.toBe(0);
    const a1 = runAction({ ws: ws1, remote: remote.url, attempt: 1, inputs: { 'test-outcome': 'failure' } });
    expect(a1.code, a1.stdout).toBe(1); // test step failed → stays failed
    expect(a1.outputs['tests']).toBe('3');
    expect(a1.outputs['write-status']).toMatch(/^written/);
    expect(a1.outputs['new-failures']).toBe('2');
    expect(a1.outputs['confirmed-flaky']).toBe('0');
    expect(a1.summary).toContain('🔴 new failure');

    const ws2 = tmp('fp-ws-');
    expect(runDemoTests(ws2, 2)).not.toBe(0); // control still fails
    const a2 = runAction({ ws: ws2, remote: remote.url, attempt: 2, inputs: { 'test-outcome': 'failure' } });
    expect(a2.code, a2.stdout).toBe(1);
    expect(a2.outputs['confirmed-flaky']).toBe('1');
    expect(a2.outputs['broken']).toBe('1');
    expect(a2.outputs['new-failures']).toBe('0');

    const findings = a2.report.report.findings as any[];
    const flaky = findings.find((f) => f.name.startsWith('demo flaky'));
    const control = findings.find((f) => f.name.startsWith('demo control'));
    expect(flaky.state).toBe('confirmed-flaky');
    expect(flaky.pattern).toBe('FAIL→PASS');
    expect(flaky.file).toBe('test/demo.test.js');
    expect(flaky.evidence.map((e: any) => e.links.attempt)).toEqual([
      'https://github.com/acme/shop/actions/runs/9001/attempts/1',
      'https://github.com/acme/shop/actions/runs/9001/attempts/2',
    ]);
    expect(control.state).toBe('broken');
    expect(control.pattern).toBe('FAIL→FAIL');
    expect(control.fingerprints).toHaveLength(1);
    expect(findings.find((f) => f.name.startsWith('cart total'))).toBeUndefined();

    expect(a2.summary).toContain('🟠 confirmed flaky');
    expect(a2.summary).toContain('⛔ broken');
    expect(a2.summary).toContain('(https://github.com/acme/shop/actions/runs/9001/attempts/1)');
    expect(a2.summary).toContain('(https://github.com/acme/shop/actions/runs/9001/attempts/2)');
    expect(a2.stdout).toContain('::warning title=Flakeprint%3A confirmed flaky (FAIL→PASS),file=test/demo.test.js::');

    const files = remoteFiles(remote.path);
    expect(files).toHaveLength(2);
    expect(files.every((f) => f.startsWith(`runs/`) && f.includes(`/${SHA}/9001-`))).toBe(true);

    // Duplicate delivery of attempt 2 → not recorded twice, same verdict.
    const again = runAction({ ws: ws2, remote: remote.url, attempt: 2, inputs: { 'test-outcome': 'failure' } });
    expect(again.outputs['write-status']).toBe('already recorded (duplicate skipped)');
    expect(again.outputs['confirmed-flaky']).toBe('1');
    expect(remoteFiles(remote.path)).toHaveLength(2);
  }, 60_000);

  it('passing tests → exit 0; Flakeprint never fails a green job on its own', () => {
    const remote = bareRemote();
    const ws = tmp('fp-ws-');
    mkdirSync(join(ws, 'reports'));
    writeFileSync(join(ws, 'reports/junit.xml'), '<testsuites><testsuite name="s"><testcase classname="c" name="ok"/></testsuite></testsuites>');
    const r = runAction({ ws, remote: remote.url, attempt: 1, inputs: { 'test-outcome': 'success' } });
    expect(r.code, r.stdout).toBe(0);
    expect(r.summary).toContain('No flaky, broken or new failures');
  });

  it('fork pull request → read-only (no push), analysis still runs, failing outcome kept', () => {
    const remote = bareRemote();
    const ws = tmp('fp-ws-');
    runDemoTests(ws, 1);
    const event = join(ws, 'event.json');
    writeFileSync(event, JSON.stringify({ pull_request: { number: 5, head: { repo: { full_name: 'stranger/shop' } } } }));
    const r = runAction({ ws, remote: remote.url, attempt: 1, inputs: { 'test-outcome': 'failure' }, env: { GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: event } });
    expect(r.code).toBe(1);
    expect(r.outputs['write-status']).toContain('fork');
    expect(r.outputs['new-failures']).toBe('2');
    expect(() => remoteFiles(remote.path)).toThrow(); // branch never created
  });

  it('dry-run writes nothing; unreachable history degrades to warning, not failure', () => {
    const remote = bareRemote();
    const ws = tmp('fp-ws-');
    mkdirSync(join(ws, 'reports'));
    writeFileSync(join(ws, 'reports/junit.xml'), '<testsuite name="s"><testcase classname="c" name="ok"/></testsuite>');
    const dry = runAction({ ws, remote: remote.url, attempt: 1, inputs: { 'dry-run': 'true', 'test-outcome': 'success' } });
    expect(dry.code).toBe(0);
    expect(dry.outputs['write-status']).toBe('not written: dry-run');
    expect(() => remoteFiles(remote.path)).toThrow();

    const down = runAction({ ws, remote: 'file:///nonexistent/remote.git', attempt: 1, inputs: { 'test-outcome': 'success' } });
    expect(down.code, down.stdout).toBe(0);
    expect(down.stdout).toContain('Could not read history');
  });

  it('no reports matched → warning, attempt still recorded with zero tests, outcome preserved', () => {
    const remote = bareRemote();
    const ws = tmp('fp-ws-');
    const r = runAction({ ws, remote: remote.url, attempt: 1, inputs: { 'test-outcome': 'failure' } });
    expect(r.code).toBe(1);
    expect(r.stdout).toContain('No JUnit XML reports matched');
    expect(r.outputs['tests']).toBe('0');
    expect(remoteFiles(remote.path)).toHaveLength(1);
  });
});
