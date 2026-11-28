/**
 * End-to-end: runs the *bundled* action (dist/index.js) the way the runner does, against a local
 * bare git remote standing in for GitHub, using the real deterministic demo test suite.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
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

let lastEnv: Record<string, string> | undefined;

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

type ActionOpts = { ws: string; remote: string; runId?: string; attempt: number; inputs?: Record<string, string>; env?: Record<string, string>; result?: { status: number | null; stdout: string; stderr: string } };

/** Async variant (the runner process must not block an in-process mock API server). */
async function runActionAsync(opts: ActionOpts): Promise<RunResult> {
  let captured: Record<string, string> = {};
  // Build env/files exactly like runAction, but spawn asynchronously.
  const fake = { status: 0, stdout: '', stderr: '' };
  const probe = runAction({ ...opts, result: fake, env: { ...opts.env, __FP_CAPTURE: '1' } }) as RunResult & { _env?: Record<string, string> };
  captured = (probe as any)._env;
  const r = await new Promise<{ status: number | null; stdout: string; stderr: string }>((resolveP) => {
    const p = spawn('node', [DIST], { cwd: opts.ws, env: captured });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('close', (status) => resolveP({ status, stdout: out, stderr: err }));
  });
  return collect(r, captured.GITHUB_OUTPUT!, captured.GITHUB_STEP_SUMMARY!);
}

function runAction(opts: ActionOpts): RunResult {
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
  lastEnv = opts.env?.__FP_CAPTURE ? env : undefined;
  const r = opts.result ?? spawnSync('node', [DIST], { cwd: opts.ws, env, encoding: 'utf8' });
  return collect(r, outputFile, summaryFile);
}

function collect(r: { status: number | null; stdout: string; stderr: string }, outputFile: string, summaryFile: string): RunResult {
  const outputs: Record<string, string> = {};
  const raw = readFileSync(outputFile, 'utf8');
  // GITHUB_OUTPUT heredoc format: name<<DELIM\nvalue\nDELIM
  for (const m of raw.matchAll(/^([\w-]+)<<(\S+)\n([\s\S]*?)\n\2$/gm)) outputs[m[1]!] = m[3]!;
  const reportPath = outputs['report-path'];
  return {
    ...(lastEnv ? { _env: lastEnv } : {}),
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
    const shardsOnBranch = files.filter((f) => f.startsWith('runs/'));
    expect(shardsOnBranch).toHaveLength(2);
    expect(shardsOnBranch.every((f) => f.includes(`/${SHA}/9001-`))).toBe(true);
    // One immutable evidence capsule for the confirmed flaky test.
    const capsules = files.filter((f) => f.startsWith('capsules/'));
    expect(capsules).toHaveLength(1);
    expect(capsules[0]).toMatch(new RegExp(`^capsules/${flaky.idHash}/${SHA.slice(0, 12)}-cap_[0-9a-f]{16}\\.json$`));

    // Duplicate delivery of attempt 2 → not recorded twice, same verdict.
    const again = runAction({ ws: ws2, remote: remote.url, attempt: 2, inputs: { 'test-outcome': 'failure' } });
    expect(again.outputs['write-status']).toBe('already recorded (duplicate skipped)');
    expect(again.outputs['confirmed-flaky']).toBe('1');
    expect(remoteFiles(remote.path)).toHaveLength(3); // capsule is immutable: not written twice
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

describe('pull request integration', () => {
  it('posts one sticky comment, then edits it in place; posts the commit status on the PR head sha; writes a preview', async () => {
    const calls: Array<{ method: string; url: string; body: any }> = [];
    const comments: Array<{ id: number; body: string }> = [];
    const server = createServer((req, res) => {
      let data = '';
      req.on('data', (c) => (data += c));
      req.on('end', () => {
        const body = data ? JSON.parse(data) : undefined;
        calls.push({ method: req.method!, url: req.url!, body });
        res.setHeader('content-type', 'application/json');
        if (req.method === 'GET' && req.url!.startsWith('/repos/acme/shop/issues/5/comments')) return res.end(JSON.stringify(comments));
        if (req.method === 'POST' && req.url === '/repos/acme/shop/issues/5/comments') {
          comments.push({ id: 77, body: body.body });
          res.statusCode = 201;
          return res.end(JSON.stringify({ id: 77 }));
        }
        if (req.method === 'PATCH' && req.url === '/repos/acme/shop/issues/comments/77') {
          comments[0]!.body = body.body;
          return res.end('{}');
        }
        if (req.method === 'POST' && req.url!.startsWith('/repos/acme/shop/statuses/')) return res.end('{}');
        res.statusCode = 404;
        res.end('{"message":"not found"}');
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const api = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const remote = bareRemote();
      const event = (ws: string) => {
        const p = join(ws, 'event.json');
        writeFileSync(p, JSON.stringify({ pull_request: { number: 5, head: { sha: 'feedface'.repeat(5), repo: { full_name: 'acme/shop' } }, base: { ref: 'main' } } }));
        return p;
      };
      const ws1 = tmp('fp-ws-');
      runDemoTests(ws1, 1);
      const preview = join(ws1, 'comment.md');
      const prEnv = (ws: string) => ({ GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: event(ws), GITHUB_API_URL: api });
      const a1 = await runActionAsync({ ws: ws1, remote: remote.url, attempt: 1, inputs: { 'test-outcome': 'failure', 'status-check': 'block', 'comment-preview': preview }, env: prEnv(ws1) });
      expect(a1.code, a1.stdout).toBe(1);
      expect(comments).toHaveLength(1);
      expect(comments[0]!.body).toContain('<!-- flakeprint:sticky-comment v1 -->');
      expect(comments[0]!.body).toContain('Regressions');
      expect(readFileSync(preview, 'utf8')).toContain('## Flakeprint');
      const st1 = calls.find((c) => c.url.startsWith('/repos/acme/shop/statuses/'))!;
      expect(st1.url).toBe(`/repos/acme/shop/statuses/${'feedface'.repeat(5)}`);
      expect(st1.body.state).toBe('failure'); // new failures are regressions until proven flaky

      const ws2 = tmp('fp-ws-');
      runDemoTests(ws2, 2);
      calls.length = 0;
      const a2 = await runActionAsync({ ws: ws2, remote: remote.url, attempt: 2, inputs: { 'test-outcome': 'failure', 'status-check': 'block' }, env: prEnv(ws2) });
      expect(a2.code, a2.stdout).toBe(1);
      expect(comments).toHaveLength(1); // edited, not re-posted
      expect(calls.some((c) => c.method === 'PATCH')).toBe(true);
      expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/comments'))).toBe(false);
      expect(comments[0]!.body).toContain('New flaky tests');
      expect(comments[0]!.body).toContain('demo flaky');
      // The broken control is still a regression, so `block` still fails.
      expect(calls.find((c) => c.url.includes('/statuses/'))!.body.state).toBe('failure');
    } finally {
      server.close();
    }
  }, 60_000);
});

describe('quarantine', () => {
  const q = (entries: string) => `version: 1\nmode: report\nbranches:\n  main: enforce\nentries:\n${entries}`;
  const entry = (name: string, fp?: string) =>
    `  - test: "test/demo.test.js::test::${name}*"\n${fp ? `    fingerprint: ${fp}\n` : ''}    reason: known\n    owner: "@acme/qa"\n    approver: "@lead"\n    since: "${new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)}"\n    expires: "${new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10)}"\n`;

  it('enforce: all failures quarantined → step passes, original outcome kept and recorded; changed fingerprint → not covered', () => {
    const remote = bareRemote();
    const ws = tmp('fp-ws-');
    runDemoTests(ws, 1);
    // Learn the real fingerprints from a dry run.
    const probe = runAction({ ws, remote: remote.url, attempt: 1, inputs: { 'dry-run': 'true', 'test-outcome': 'failure' } });
    const fps = Object.fromEntries((probe.report.report.findings as any[]).map((f) => [f.name.split(':')[0], f.fingerprints[0]]));
    mkdirSync(join(ws, '.flakeprint'), { recursive: true });
    writeFileSync(join(ws, '.flakeprint/quarantine.yml'), q(entry('demo flaky', fps['demo flaky']) + entry('demo control', fps['demo control'])));
    const ok = runAction({ ws, remote: remote.url, attempt: 1, inputs: { 'test-outcome': 'failure' } });
    expect(ok.code, ok.stdout).toBe(0);
    expect(ok.outputs['original-outcome']).toBe('failure');
    expect(ok.outputs['effective-outcome']).toBe('success');
    expect(ok.outputs['quarantined-failures']).toBe('2');
    expect(ok.summary).toContain('every failure is quarantined');
    expect(ok.report.attempt.quarantine).toMatchObject({ mode: 'enforce', suppressed: true, originalOutcome: 'failure' });

    writeFileSync(join(ws, '.flakeprint/quarantine.yml'), q(entry('demo flaky', fps['demo flaky']) + entry('demo control', 'fp_000000000000')));
    const changed = runAction({ ws, remote: remote.url, attempt: 1, runId: '9002', inputs: { 'test-outcome': 'failure' } });
    expect(changed.code).toBe(1);
    expect(changed.stdout).toContain('could be hiding a real regression');
    expect(changed.outputs['effective-outcome']).toBe('failure');

    // report mode never changes the outcome
    const report = runAction({ ws, remote: remote.url, attempt: 1, runId: '9003', inputs: { 'test-outcome': 'failure', quarantine: 'report' } });
    expect(report.code).toBe(1);
  });

  it('quarantine-propose opens one PR for repeat flakes only', async () => {
    const remote = bareRemote();
    // Two commits where "demo flaky" fails then passes.
    for (const [sha, run] of [['a'.repeat(40), '100'], ['b'.repeat(40), '200']] as const) {
      for (const attempt of [1, 2]) {
        const ws = tmp('fp-ws-');
        runDemoTests(ws, attempt);
        runAction({ ws, remote: remote.url, attempt, runId: run, inputs: { 'test-outcome': 'failure' }, env: { GITHUB_SHA: sha } });
      }
    }
    const calls: Array<{ method: string; url: string; body: any }> = [];
    const server = createServer((req, res) => {
      let data = '';
      req.on('data', (c) => (data += c));
      req.on('end', () => {
        calls.push({ method: req.method!, url: req.url!, body: data ? JSON.parse(data) : undefined });
        res.setHeader('content-type', 'application/json');
        const u = req.url!;
        if (u === '/repos/acme/shop') return res.end('{"default_branch":"main"}');
        if (u === '/repos/acme/shop/git/ref/heads/main') return res.end('{"object":{"sha":"abc"}}');
        if (req.method === 'GET' && (u.startsWith('/repos/acme/shop/git/ref/heads/flakeprint') || u.startsWith('/repos/acme/shop/contents/'))) {
          res.statusCode = 404;
          return res.end('{"message":"Not Found"}');
        }
        if (req.method === 'GET' && u.startsWith('/repos/acme/shop/pulls')) return res.end('[]');
        if (u === '/repos/acme/shop/pulls') return res.end('{"number":12,"html_url":"https://github.com/acme/shop/pull/12"}');
        res.end('{}');
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    try {
      const ws = tmp('fp-ws-');
      const r = await runActionAsync({ ws, remote: remote.url, attempt: 1, inputs: { mode: 'quarantine-propose' }, env: { GITHUB_API_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}` } });
      expect(r.code, r.stdout).toBe(0);
      expect(r.outputs['quarantine-proposed']).toBe('1');
      expect(r.outputs['quarantine-pr']).toBe('https://github.com/acme/shop/pull/12');
      const put = calls.find((c) => c.method === 'PUT')!;
      expect(put.url).toBe('/repos/acme/shop/contents/.flakeprint/quarantine.yml');
      const yaml = Buffer.from(put.body.content, 'base64').toString('utf8');
      expect(yaml).toContain('demo flaky');
      expect(yaml).not.toContain('demo control'); // broken, never flaky
      expect(calls.find((c) => c.method === 'POST' && c.url === '/repos/acme/shop/git/refs')!.body.ref).toBe('refs/heads/flakeprint/quarantine-proposal');
    } finally {
      server.close();
    }
  }, 60_000);
});
