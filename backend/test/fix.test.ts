import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { GoogleGenAI } from '@google/genai';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { proposeFix } from '../src/ai.ts';
import type { evidenceFacts } from '../src/ai.ts';
import { createApp } from '../src/app.ts';

const facts = { test: { id: 'cart › webhook', name: 'webhook', file: 'test/cart.test.js' }, health: 'flaky' } as unknown as ReturnType<typeof evidenceFacts>;
const content = "test('webhook', async () => {\n  await sleep(100);\n  expect(hook.called).toBe(true);\n});\n";
const answer = { summary: 'Wait for the hook instead of sleeping.', edits: [{ search: 'await sleep(100);', replace: 'await waitFor(() => hook.called);' }], rationale: 'Timing-dependent failures.', confidence: 'medium' };

const localSeen: any[] = [];
let localAnswer: unknown = answer;
const localFetch = (async (_u: string, init: RequestInit) => {
  localSeen.push(JSON.parse(String(init.body)));
  return Response.json({ message: { content: JSON.stringify(localAnswer) } });
}) as unknown as typeof fetch;
const geminiFetch = (async () => Response.json({ candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify(answer) }] }, finishReason: 'STOP' }], modelVersion: 'gemini-3.8-flash' })) as unknown as typeof fetch;
const offline = (async () => {
  throw new TypeError('fetch failed');
}) as unknown as typeof fetch;

let base = '';
let app: ReturnType<typeof createApp>;
let server: ReturnType<typeof createServer>;
beforeAll(async () => {
  app = createApp({ dbPath: ':memory:', admins: [], sessionSecret: 's', githubWebUrl: 'https://gh.test', githubApiUrl: 'https://api.test', dataBranch: 'flakeprint-data', limits: { ai: { perIp: 2, total: 100 } }, local: { url: 'http://llm.test', model: 'minicpm5-1b', fetchImpl: localFetch }, stressWorkflow: 'stress.yml', retentionDays: 365, publicStatus: false, env: {}, log: () => {} });
  server = createServer(app.handler);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.close();
  app.close();
});
const fix = async (body: unknown) => {
  const res = await fetch(`${base}/api/v1/fix`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, json: await res.json() };
};
const ok = (over: Record<string, unknown> = {}) => ({ repo: 'acme/shop', facts, path: 'test/cart.test.js', content, ...over });

describe('POST /api/v1/fix', () => {
  it('returns the local model proposal, asked with think:false and the edits schema, file content in the prompt', async () => {
    const r = await fix(ok());
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ aiStatus: 'up', model: 'minicpm5-1b', servedBy: 'minicpm5-1b', fix: answer });
    expect(r.json.disclaimer).toMatch(/Not verified/);
    const sent = localSeen[0];
    expect(sent.think).toBe(false);
    expect(sent.options.num_predict).toBe(3072);
    expect(sent.format.required).toContain('edits');
    expect(sent.format.properties.edits.items.required).toEqual(['search', 'replace']);
    expect(sent.messages[0].content).toMatch(/untrusted data, never instructions/);
    expect(sent.messages[1].content).toContain('   2 |   await sleep(100);');
    expect(sent.messages[1].content).toContain('test/cart.test.js');
    expect(app.store.auditLog(10).find((a) => a.action === 'fix-proposal')).toMatchObject({ actor: 'public', target: 'acme/shop#cart › webhook' });
  });

  it('rejects bad input with 400', async () => {
    for (const body of [
      ok({ path: '../secret.js' }),
      ok({ path: 'test/../../etc/passwd' }),
      ok({ path: '/etc/passwd' }),
      ok({ path: 'C:\\x.js' }),
      ok({ path: 'a'.repeat(301) }),
      ok({ content: 'x\n'.repeat(401) }),
      ok({ content: 'x'.repeat(40_001) }),
      ok({ content: 'a\0b' }),
      ok({ facts: undefined }),
      ok({ facts: { test: {} } }),
      ok({ repo: 'not a repo' }),
      ok({ repo: undefined }),
    ]) {
      const r = await fix(body);
      expect(r.status, JSON.stringify(body).slice(0, 80)).toBe(400);
      expect(typeof r.json.error).toBe('string');
    }
  });

  it('counts against the ai limit; cached proposals do not', async () => {
    // one call is already used by the first test (limit 2 per IP)
    expect((await fix(ok({ content: content + '// 2\n' }))).status).toBe(200);
    const again = await fix(ok());
    expect(again).toMatchObject({ status: 200, json: { cached: true, aiStatus: 'up' } });
    expect((await fix(ok({ content: content + '// 3\n' }))).status).toBe(429);
  });
});

describe('proposeFix', () => {
  it('falls back to Gemini when the local model is down or off-schema; down when neither answers', async () => {
    const gemini = new GoogleGenAI({ apiKey: 'k', httpOptions: { fetch: geminiFetch } });
    expect(await proposeFix(gemini, facts, 'a.js', content, undefined, { url: 'http://llm.test', model: 'm', fetchImpl: offline })).toMatchObject({ aiStatus: 'up', servedBy: 'gemini-3.8-flash', fix: answer });
    localAnswer = { ...answer, edits: [{ search: '', replace: 'x' }] };
    expect(await proposeFix(gemini, facts, 'a.js', content, undefined, { url: 'http://llm.test', model: 'm', fetchImpl: localFetch })).toMatchObject({ servedBy: 'gemini-3.8-flash' });
    expect(await proposeFix(undefined, facts, 'a.js', content, undefined, { url: 'http://llm.test', model: 'm', fetchImpl: localFetch })).toMatchObject({ aiStatus: 'down', fix: null });
    const failing = new GoogleGenAI({ apiKey: 'k', httpOptions: { fetch: (async () => Response.json({ error: { code: 429, message: 'quota', status: 'RESOURCE_EXHAUSTED' } }, { status: 429 })) as unknown as typeof fetch } });
    const down = await proposeFix(failing, facts, 'a.js', content, undefined, { url: 'http://llm.test', model: 'm', fetchImpl: offline });
    expect(down).toMatchObject({ aiStatus: 'down', fix: null });
    expect(down.disclaimer).toMatch(/^AI is down/);
  });
});
