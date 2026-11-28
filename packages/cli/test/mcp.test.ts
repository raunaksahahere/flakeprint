import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const CLI = resolve(import.meta.dirname, '../dist/flakeprint.mjs');
const STRESS_DEMO = resolve(import.meta.dirname, '../../../demo/stress');
const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([k, v]) => v !== undefined && !/^(GITHUB_|GITLAB|CI_|CIRCLE|BUILDKITE|TF_BUILD|BITBUCKET|JENKINS|FLAKEPRINT_)/.test(k))) as Record<string, string>;

// A fake hosted backend: the CLI's hosted tools must call it over HTTP.
const seen: string[] = [];
const backend = createServer((req, res) => {
  seen.push(`${req.method} ${req.url}`);
  res.setHeader('content-type', 'application/json');
  if (req.url === '/api/v1/repos/acme/shop/tests') return res.end(JSON.stringify({ repo: 'acme/shop', tests: [{ idHash: 'abcdef0123456789', testId: 'cart::webhook', name: 'cart webhook', health: 'flaky', executions: 9, failures: 3, scoreShown: true, flakeRate: 0.3, flakeRateLower: 0.1, flakeRateUpper: 0.6, ciMinutesLost: 2 }] }));
  if (req.url === '/api/v1/repos/acme/shop/stress') {
    res.statusCode = 429;
    return res.end(JSON.stringify({ error: 'stress limit reached for your address; retry in 60 min' }));
  }
  res.statusCode = 404;
  res.end(JSON.stringify({ error: 'not found' }));
});
let backendUrl = '';

beforeAll(async () => {
  execFileSync('node', ['build.mjs'], { cwd: resolve(import.meta.dirname, '..'), stdio: 'ignore' });
  await new Promise<void>((r) => backend.listen(0, '127.0.0.1', r));
  backendUrl = `http://127.0.0.1:${(backend.address() as AddressInfo).port}`;
});
afterAll(() => void backend.close());

function project(): string {
  const d = mkdtempSync(join(tmpdir(), 'fp-mcp-'));
  execFileSync('git', ['init', '-q'], { cwd: d });
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init'], { cwd: d });
  execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/acme/shop.git'], { cwd: d });
  return d;
}

async function connect(cwd: string, args: string[] = []) {
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [CLI, 'mcp', ...args], cwd, env: cleanEnv, stderr: 'pipe' }));
  return client;
}
const text = (r: any) => r.content.map((c: any) => c.text).join('\n') as string;

describe('flakeprint mcp (stdio)', () => {
  it('local only by default; --backend adds the hosted tools; --no-run removes run_tests', async () => {
    const d = project();
    const local = await connect(d);
    const names = (await local.listTools()).tools.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(['analyze_local_reports', 'local_report', 'run_tests', 'doctor', 'setup_workflow', 'propose_quarantine']));
    expect(names).not.toContain('explain_test');
    expect(local.getInstructions()).toMatch(/No backend configured/);
    await local.close();

    const both = await connect(d, ['--backend', backendUrl, '--no-run']);
    const n2 = (await both.listTools()).tools.map((t) => t.name);
    expect(n2).toEqual(expect.arrayContaining(['explain_test', 'repo_report', 'start_stress_run', 'analyze_local_reports']));
    expect(n2).not.toContain('run_tests');
    const t = await both.callTool({ name: 'list_tests', arguments: { repo: 'acme/shop' } });
    expect(text(t)).toMatch(/cart webhook \| flaky \| 30\.0% \(10\.0%–60\.0%\)/);
    const s = await both.callTool({ name: 'start_stress_run', arguments: { repo: 'acme/shop' } });
    expect(s.isError).toBe(true);
    expect(text(s)).toMatch(/stress limit reached.*HTTP 429/);
    expect(seen).toContain('POST /api/v1/repos/acme/shop/stress');
    await both.close();
  }, 30_000);

  it('analyzes local reports against local history and reports on it (stdout stays clean JSON-RPC)', async () => {
    const d = project();
    mkdirSync(join(d, 'reports'));
    const xml = (f: boolean) => `<testsuite name="s"><testcase classname="cart" name="adds" file="t.js"/><testcase classname="cart" name="webhook" file="t.js">${f ? '<failure message="webhook not received within 500ms"/>' : ''}</testcase></testsuite>`;
    writeFileSync(join(d, 'reports/junit.xml'), xml(true));
    execFileSync(process.execPath, [CLI, 'record'], { cwd: d, env: cleanEnv, stdio: 'ignore' });
    writeFileSync(join(d, 'reports/junit.xml'), xml(false));
    const c = await connect(d);
    const a = await c.callTool({ name: 'analyze_local_reports', arguments: {} });
    expect(a.isError, text(a)).toBeFalsy();
    expect(text(a)).toMatch(/2 tests\*\* analysed/);
    const r = await c.callTool({ name: 'local_report', arguments: {} });
    expect(text(r)).toMatch(/# Flakeprint reliability report/);
    const step = await c.callTool({ name: 'setup_workflow', arguments: {} });
    expect(text(step)).toContain('raunaksahahere/flakeprint@v0');
    await c.close();
  }, 30_000);

  it('run_tests stress finds the run-order flake and the timezone-dependent test', async () => {
    const d = project();
    cpSync(STRESS_DEMO, d, { recursive: true });
    const c = await connect(d);
    const r = await c.callTool({ name: 'run_tests', arguments: { mode: 'stress', command: 'npm test --silent', runs: 4, env: ['TZ=UTC', 'TZ=Asia/Kolkata'], results: ['reports/*.xml'] } }, undefined, { timeout: 120_000 });
    expect(r.isError, text(r)).toBeFalsy();
    expect(text(r)).toMatch(/Confirmed flaky \(failed and passed in the same environment\): 2/);
    expect((r.structuredContent as any).environmentDependent).toHaveLength(1);
    const noFw = await c.callTool({ name: 'run_tests', arguments: { mode: 'retry', command: 'true' } });
    expect(noFw.isError).toBe(true);
    await c.close();
  }, 150_000);
});
