import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { GoogleGenAI } from '@google/genai';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildResults, countResults, encodeShard, jobKey, parseJUnitXml, settingsKey, shardPath } from '@flakeprint/core';
import type { AttemptShard, TestSettings } from '@flakeprint/core';
import { sha256 } from '../src/auth.ts';
import { createApp } from '../src/app.ts';

const KEYS = { admin: 'k-admin-123', viewer: 'k-viewer-123', scoped: 'k-scoped-123', analyst: 'k-analyst-123' };
const API_KEYS = [`ops:admin:${sha256(KEYS.admin)}`, `dash:viewer:${sha256(KEYS.viewer)}`, `bot:maintainer:${sha256(KEYS.scoped)}:other/*`, `dev:analyst:${sha256(KEYS.analyst)}`].join(',');
const SECRET = 'webhook-secret';
const settings: TestSettings = { workflow: 'ci.yml', job: 'test', os: 'Linux', arch: 'X64' };

function shard(sha: string, runId: number, attempt: number, flaky: 'P' | 'F'): AttemptShard {
  const results = buildResults([parseJUnitXml(`<testsuite name="s"><testcase classname="cart" name="ok" file="t.js"/><testcase classname="cart" name="webhook" file="t.js">${flaky === 'F' ? '<failure message="connect ECONNRESET while waiting for webhook"/>' : ''}</testcase></testsuite>`)]);
  const run = `https://github.com/acme/shop/actions/runs/${runId}`;
  return { attempt: { schema: 'flakeprint.attempt/v1', detectorVersion: 't', repo: 'acme/shop', sha, ref: 'refs/heads/main', event: 'push', runId: String(runId), runAttempt: attempt, workflow: 'ci.yml', job: 'test', jobKey: jobKey(settings), settings, settingsKey: settingsKey(settings), links: { run, attempt: `${run}/attempts/${attempt}` }, testOutcome: flaky === 'F' ? 'failure' : 'success', recordedAt: new Date(Date.UTC(2026, 10, 1 + (runId % 25), 0, 0, attempt)).toISOString(), counts: countResults(results), reports: [] }, results };
}
const sha = (i: number) => i.toString(16).padStart(40, '0');
// 12 commits; webhook flips on every 3rd.
const history: AttemptShard[] = [];
for (let c = 1; c <= 12; c++) {
  history.push(shard(sha(c), 100 + c, 1, c % 3 === 0 ? 'F' : 'P'));
  if (c % 3 === 0) history.push(shard(sha(c), 100 + c, 2, 'P'));
}

// --- mocks: GitHub, Anthropic, Jira ---
const ghCalls: string[] = [];
const ghFetch = (async (url: string, init?: RequestInit) => {
  const u = String(url);
  ghCalls.push(`${init?.method ?? 'GET'} ${u}`);
  if (u.includes('/git/trees/flakeprint-data')) return Response.json({ truncated: false, tree: history.slice(0, 4).map((s, i) => ({ path: shardPath(s.attempt), type: 'blob', sha: `b${i}` })) });
  const b = /\/git\/blobs\/b(\d)$/.exec(u);
  if (b) return Response.json({ encoding: 'base64', content: encodeShard(history[Number(b[1])]!).toString('base64') });
  if (u.endsWith('/actions/workflows/stress.yml/dispatches')) return new Response(null, { status: 204 });
  if (u.includes('/actions/workflows/stress.yml/runs')) return Response.json({ workflow_runs: [{ id: 555, html_url: 'https://github.com/acme/shop/actions/runs/555', created_at: new Date().toISOString(), event: 'workflow_dispatch' }] });
  if (u.endsWith('/actions/runs/555')) return Response.json({ status: 'in_progress', conclusion: null, html_url: 'https://github.com/acme/shop/actions/runs/555', run_attempt: 1 });
  if (u.endsWith('/rest/api/3/issue')) return Response.json({ key: 'FP-7' }, { status: 201 });
  return new Response('{"message":"nf"}', { status: 404 });
}) as unknown as typeof fetch;

let aiRequests: Array<{ url: string; body: any }> = [];
const geminiFetch = (async (url: string | URL | Request, init?: RequestInit) => {
  aiRequests.push({ url: String(url), body: JSON.parse(String(init?.body)) });
  const answer = { summary: 'Fails only with ECONNRESET on a third of commits.', hypotheses: [{ cause: 'Webhook server not ready', supportingEvidence: ['network fingerprint'], evidenceAgainst: [], likelihood: 'plausible' }, { cause: 'Port reuse between tests', supportingEvidence: [], evidenceAgainst: ['no EADDRINUSE'], likelihood: 'possible' }], investigationSteps: ['Log server readiness'], confidence: 'medium', caveats: ['Only 12 commits'] };
  return Response.json({ candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify(answer) }] }, finishReason: 'STOP' }], modelVersion: 'gemini-3.8-flash', usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10 } });
}) as unknown as typeof fetch;

let base = '';
let app: ReturnType<typeof createApp>;
let server: ReturnType<typeof createServer>;
beforeAll(async () => {
  app = createApp({
    dbPath: ':memory:', apiKeys: API_KEYS, webhookSecret: SECRET, githubToken: 'ghs_test', githubApiUrl: 'https://api.test', dataBranch: 'flakeprint-data',
    gemini: new GoogleGenAI({ apiKey: 'gemini-test-key', httpOptions: { fetch: geminiFetch } }), stressWorkflow: 'stress.yml', retentionDays: 365, publicStatus: true,
    env: { JIRA_BASE_URL: 'https://acme.atlassian.net', JIRA_EMAIL: 'a@b', JIRA_API_TOKEN: 't', JIRA_PROJECT_KEY: 'FP' }, fetchImpl: ghFetch, log: () => {},
  });
  server = createServer(app.handler);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.close();
  app.close();
});

const call = async (method: string, path: string, key?: string, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await fetch(base + path, { method, headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...(body !== undefined && typeof body !== 'string' ? { 'content-type': 'application/json' } : {}), ...headers }, ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}) });
  const text = await res.text();
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, json };
};

describe('backend', () => {
  it('health and status page', async () => {
    const h = await call('GET', '/healthz');
    expect(h.json).toMatchObject({ status: 'ok', ai: true, github: true, webhooks: true });
    const page = await fetch(base + '/');
    expect(page.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(await page.text()).toContain('<h1>Flakeprint backend</h1>');
  });

  it('API keys and roles', async () => {
    expect((await call('GET', '/api/v1/repos')).status).toBe(401);
    expect((await call('GET', '/api/v1/repos', 'wrong')).status).toBe(401);
    expect((await call('GET', '/api/v1/repos', KEYS.viewer)).status).toBe(200);
    expect((await call('POST', '/api/v1/repos/acme/shop/ingest', KEYS.viewer, '')).status).toBe(403);
    expect((await call('POST', '/api/v1/repos/acme/shop/ingest', KEYS.scoped, '')).status).toBe(403); // scoped to other/*
    expect((await call('GET', '/api/v1/audit', KEYS.viewer)).status).toBe(403);
  });

  it('analyzes uploaded reports in any format', async () => {
    const r = await call('POST', '/api/v1/analyze', KEYS.analyst, {
      repo: 'acme/adhoc',
      reports: [
        { name: 'junit.xml', content: '<testsuite name="s"><testcase classname="c" name="a"><failure message="x"/></testcase></testsuite>' },
        { name: 'ctrf.json', content: JSON.stringify({ results: { tests: [{ name: 'b', status: 'passed', duration: 1 }] } }) },
      ],
    });
    expect(r.status).toBe(200);
    expect(r.json.formats).toEqual(['junit', 'ctrf']);
    expect(r.json.report.counts['new-failure']).toBe(1);
    expect((await call('POST', '/api/v1/analyze', KEYS.analyst, { reports: [] })).status).toBe(400);
  });

  it('ingests shards idempotently and serves overview, tests, analytics and a test', async () => {
    const body = history.slice(4).map((s) => encodeShard(s).toString('base64')).join('\n');
    const r = await call('POST', '/api/v1/repos/acme/shop/ingest', KEYS.admin, body);
    expect(r.json.added).toBe(history.length - 4);
    expect((await call('POST', '/api/v1/repos/acme/shop/ingest', KEYS.admin, body)).json.added).toBe(0);
    const t = await call('GET', '/api/v1/repos/acme/shop/tests', KEYS.viewer);
    const webhook = t.json.tests.find((x: any) => x.name === 'webhook');
    expect(webhook.flipCommits).toBeGreaterThanOrEqual(2);
    const one = await call('GET', `/api/v1/repos/acme/shop/tests/${webhook.idHash}`, KEYS.viewer);
    expect(one.json.advice.decidesMerge).toBe(false);
    expect((await call('GET', '/api/v1/repos/acme/shop/overview', KEYS.viewer)).json.overview.tracked).toBe(2);
    expect((await call('GET', '/api/v1/repos/acme/shop/analytics?period=day', KEYS.viewer)).json.series.length).toBeGreaterThan(0);
  });

  it('GitHub webhook: signature, idempotent delivery, sync job mirrors the data branch', async () => {
    const payload = JSON.stringify({ action: 'completed', repository: { full_name: 'acme/shop' }, workflow_run: { status: 'completed' } });
    const sig = 'sha256=' + createHmac('sha256', SECRET).update(payload).digest('hex');
    const hdr = (s: string, id = '72d3162e-cc78-11e3-81ab-4c9367dc0958') => ({ 'x-hub-signature-256': s, 'x-github-delivery': id, 'x-github-event': 'workflow_run', 'content-type': 'application/json' });
    expect((await call('POST', '/webhooks/github', undefined, payload, hdr('sha256=' + '0'.repeat(64)))).status).toBe(401);
    const ok = await call('POST', '/webhooks/github', undefined, payload, hdr(sig));
    expect(ok.status).toBe(202);
    for (let i = 0; i < 40 && app.store.job(ok.json.queued)?.status !== 'done'; i++) await new Promise((r) => setTimeout(r, 100));
    const job = await call('GET', `/api/v1/jobs/${ok.json.queued}`, KEYS.viewer);
    expect(job.json.job).toMatchObject({ kind: 'sync', status: 'done', result: { added: 4 } });
    expect((await call('POST', '/webhooks/github', undefined, payload, hdr(sig))).json).toEqual({ duplicate: true });
    const t = await call('GET', '/api/v1/repos/acme/shop/overview', KEYS.viewer);
    expect(t.json.overview.attempts).toBe(history.length);
  });

  it('AI explanation: facts kept separate, Gemini Flash with a JSON schema, cached per evidence', async () => {
    const t = await call('GET', '/api/v1/repos/acme/shop/tests', KEYS.viewer);
    const id = t.json.tests.find((x: any) => x.name === 'webhook').idHash;
    expect((await call('POST', `/api/v1/repos/acme/shop/tests/${id}/explain`, KEYS.viewer)).status).toBe(403);
    aiRequests = [];
    const e = await call('POST', `/api/v1/repos/acme/shop/tests/${id}/explain`, KEYS.analyst);
    expect(e.status).toBe(200);
    expect(e.json.facts.sameCommitFlipCommits).toBeGreaterThanOrEqual(2);
    expect(e.json.ai.hypotheses).toHaveLength(2);
    expect(e.json.disclaimer).toMatch(/Not a diagnosis/);
    const req = aiRequests[0]!;
    expect(req.url).toContain('models/gemini-3.8-flash:generateContent');
    expect(req.body.generationConfig.responseMimeType).toBe('application/json');
    expect(req.body.generationConfig.responseJsonSchema.required).toContain('hypotheses');
    expect(JSON.stringify(req.body.contents)).toContain('ECONNRESET');
    expect(JSON.stringify(req.body.systemInstruction)).toContain('not a diagnosis');
    expect(e.json.servedBy).toBe('gemini-3.8-flash');
    const direct = await call('POST', '/api/v1/explain', KEYS.analyst, { repo: 'acme/shop', facts: e.json.facts });
    expect(direct.json.ai.summary).toContain('ECONNRESET');
    expect((await call('POST', '/api/v1/explain', KEYS.analyst, { repo: 'acme/shop' })).status).toBe(400);
    aiRequests = [];
    const again = await call('POST', `/api/v1/repos/acme/shop/tests/${id}/explain`, KEYS.analyst);
    expect(again.json.cached).toBe(true);
    expect(aiRequests).toHaveLength(0);
  });

  it('tickets, stress dispatch, org overview, audit', { timeout: 20_000 }, async () => {
    const t = await call('GET', '/api/v1/repos/acme/shop/tests', KEYS.viewer);
    const id = t.json.tests.find((x: any) => x.name === 'webhook').idHash;
    expect((await call('POST', `/api/v1/repos/acme/shop/tests/${id}/ticket`, KEYS.analyst, { provider: 'jira' })).json).toEqual({ provider: 'jira', key: 'FP-7', url: 'https://acme.atlassian.net/browse/FP-7' });
    expect((await call('POST', `/api/v1/repos/acme/shop/tests/${id}/ticket`, KEYS.analyst, { provider: 'linear' })).status).toBe(503);

    const s = await call('POST', '/api/v1/repos/acme/shop/stress', KEYS.admin, { command: 'npm test', runs: 3 });
    expect(s.status).toBe(202);
    let job = await call('GET', `/api/v1/jobs/${s.json.job}`, KEYS.viewer);
    for (let i = 0; i < 40 && job.json.job.status !== 'done'; i++) {
      await new Promise((r) => setTimeout(r, 250));
      job = await call('GET', `/api/v1/jobs/${s.json.job}`, KEYS.viewer);
    }
    expect(job.json.job.result).toMatchObject({ dispatched: true, runId: 555 });
    expect(job.json.run.status).toBe('in_progress');
    expect(ghCalls.some((c) => c.startsWith('POST https://api.test/repos/acme/shop/actions/workflows/stress.yml/dispatches'))).toBe(true);

    const org = await call('GET', '/api/v1/orgs/acme/overview', KEYS.viewer);
    expect(org.json.totals.repos).toBe(1); // acme/adhoc was analysed without storing history
    expect(org.json.repos[0].repo).toBe('acme/shop');
    const audit = await call('GET', '/api/v1/audit', KEYS.admin);
    expect(audit.json.audit.map((a: any) => a.action)).toEqual(expect.arrayContaining(['ingest', 'explain', 'ticket', 'stress', 'analyze']));
    expect((await call('GET', '/nope')).status).toBe(404);
  });
});
