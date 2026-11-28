import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { createServer, httpApi, registerRemoteTools, renderExplanation } from '../src/index.ts';
import type { ApiCall } from '../src/index.ts';

const rows = [
  { idHash: '1111aaaa2222bbbb', testId: 'pay::retries', name: 'pay retries', health: 'flaky', executions: 10, failures: 4, scoreShown: true, flakeRate: 0.25, flakeRateLower: 0.1, flakeRateUpper: 0.5, ciMinutesLost: 3 },
  { idHash: '3333cccc4444dddd', testId: 'pay::refund', name: 'pay refund | partial', health: 'broken', executions: 3, failures: 3, scoreShown: false, ciMinutesLost: 1 },
];

async function client(api: ApiCall) {
  const server = createServer();
  registerRemoteTools(server, { api });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const c = new Client({ name: 't', version: '1' });
  await c.connect(b);
  return c;
}
const text = (r: any) => r.content.map((x: any) => x.text).join('\n') as string;

describe('@flakeprint/mcp tools', () => {
  it('resolves tests by idHash prefix, and escapes Markdown table cells', async () => {
    const calls: string[] = [];
    const c = await client(async (m, p) => {
      calls.push(`${m} ${p}`);
      if (p.endsWith('/tests')) return { status: 200, body: { tests: rows } };
      if (p.endsWith('/tests/3333cccc4444dddd')) return { status: 200, body: { advice: { recommendation: 'investigate', reasons: ['fails on every run'] } } };
      return { status: 404, body: { error: 'not found' } };
    });
    const g = await c.callTool({ name: 'get_test', arguments: { repo: 'acme/pay', test: '3333cc' } });
    expect(text(g)).toMatch(/pay refund .*broken.*investigate/s);
    const l = await c.callTool({ name: 'list_tests', arguments: { repo: 'acme/pay' } });
    expect(text(l)).toContain('pay refund \\| partial');
    expect(text(l)).toContain('not enough runs');
    expect(calls).toContain('GET /api/v1/repos/acme/pay/tests/3333cccc4444dddd');
  });

  it('turns backend errors and outages into tool errors', async () => {
    const down = await client(async () => {
      throw new Error('ECONNREFUSED');
    });
    const r = await down.callTool({ name: 'list_repos', arguments: {} });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/did not answer: ECONNREFUSED/);
    const limited = await client(async () => ({ status: 429, body: { error: 'ai limit reached' } }));
    expect(text(await limited.callTool({ name: 'repo_overview', arguments: { repo: 'a/b' } }))).toMatch(/ai limit reached \(HTTP 429\)/);
  });

  it('keeps facts and AI hypotheses in separate sections; AI down still gives the facts', () => {
    const facts = { test: { id: 'pay::retries', name: 'pay retries', health: 'flaky' }, executions: [] };
    const down = renderExplanation('acme/pay', { facts, ai: null, aiStatus: 'down', disclaimer: 'AI is down: no key.' });
    expect(down).toMatch(/## Observed facts[\s\S]*## AI hypotheses\n\nAI is down: no key\.[\s\S]*label anything you add as a hypothesis/);
    const up = renderExplanation('acme/pay', { facts, aiStatus: 'up', disclaimer: 'Not a diagnosis.', servedBy: 'gemini-3.8-flash', ai: { summary: 'S', hypotheses: [{ cause: 'race', supportingEvidence: ['a'], evidenceAgainst: [], likelihood: 'plausible' }], investigationSteps: ['log'], confidence: 'low', caveats: [] } });
    expect(up.indexOf('## Observed facts')).toBeLessThan(up.indexOf('## AI hypotheses (gemini-3.8-flash) — not a diagnosis'));
  });

  it('httpApi sends JSON and parses errors', async () => {
    const seen: Array<{ url: string; init: RequestInit }> = [];
    const api = httpApi('https://fp.test/', (async (url: string, init: RequestInit) => {
      seen.push({ url, init });
      return new Response(JSON.stringify({ error: 'bad repo' }), { status: 400 });
    }) as unknown as typeof fetch);
    const r = await api('POST', '/api/v1/analyze', { a: 1 });
    expect(r).toEqual({ status: 400, body: { error: 'bad repo' } });
    expect(seen[0]!.url).toBe('https://fp.test/api/v1/analyze');
    expect(seen[0]!.init.body).toBe('{"a":1}');
  });
});
