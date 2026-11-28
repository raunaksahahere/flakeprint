import { describe, expect, it } from 'vitest';
import { COMMENT_MARKER } from '@flakeprint/core';
import { Api, ApiError, retryDelay } from '../../src/api.ts';
import { setCommitStatus, upsertStickyComment } from '../../src/pr.ts';

type Call = { method: string; url: string; body?: any };

function mockGitHub(comments: Array<{ id: number; body: string }>, opts: { failFirst?: number; status?: number } = {}) {
  const calls: Call[] = [];
  let failures = opts.failFirst ?? 0;
  const f = (async (url: string, init: RequestInit) => {
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, url, body });
    if (failures > 0) {
      failures--;
      return new Response('{"message":"rate limited"}', { status: 429, headers: { 'retry-after': '1' } });
    }
    if (opts.status) return new Response('{"message":"Resource not accessible by integration"}', { status: opts.status });
    if (method === 'GET') return Response.json(comments);
    if (method === 'POST' && url.includes('/comments')) return Response.json({ id: 99, body: body.body }, { status: 201 });
    return Response.json({});
  }) as unknown as typeof fetch;
  const slept: number[] = [];
  const api = new Api({ apiUrl: 'https://api.test', token: 't', fetchImpl: f, sleep: async (ms) => void slept.push(ms) });
  return { api, calls, slept };
}

const body = `${COMMENT_MARKER}\n## Flakeprint\nnew`;

describe('sticky PR comment', () => {
  it('creates the comment when none exists', async () => {
    const { api, calls } = mockGitHub([{ id: 1, body: 'lgtm' }]);
    expect(await upsertStickyComment(api, 'acme/app', 7, body)).toEqual({ action: 'created', id: 99 });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'GET https://api.test/repos/acme/app/issues/7/comments?per_page=100&page=1',
      'POST https://api.test/repos/acme/app/issues/7/comments',
    ]);
  });

  it('edits the existing marked comment in place instead of posting again', async () => {
    const { api, calls } = mockGitHub([{ id: 1, body: 'lgtm' }, { id: 42, body: `${COMMENT_MARKER}\nold` }]);
    expect(await upsertStickyComment(api, 'acme/app', 7, body)).toEqual({ action: 'updated', id: 42 });
    expect(calls[1]).toMatchObject({ method: 'PATCH', url: 'https://api.test/repos/acme/app/issues/comments/42', body: { body } });
  });

  it('auto mode with nothing to report does not create a new comment', async () => {
    const { api, calls } = mockGitHub([]);
    expect(await upsertStickyComment(api, 'acme/app', 7, body, true)).toEqual({ action: 'skipped' });
    expect(calls).toHaveLength(1);
  });

  it('refuses bodies without the marker', async () => {
    const { api } = mockGitHub([]);
    await expect(upsertStickyComment(api, 'acme/app', 7, 'hi')).rejects.toThrow(/marker/);
  });

  it('surfaces permission errors (caller turns them into warnings)', async () => {
    const { api } = mockGitHub([], { status: 403 });
    await expect(upsertStickyComment(api, 'acme/app', 7, body)).rejects.toBeInstanceOf(ApiError);
  });
});

describe('commit status + backoff', () => {
  it('posts the flakeprint status on the given sha', async () => {
    const { api, calls } = mockGitHub([]);
    await setCommitStatus(api, 'acme/app', 'abc', { state: 'failure', description: 'x'.repeat(300) }, 'https://run');
    expect(calls[0]!.url).toBe('https://api.test/repos/acme/app/statuses/abc');
    expect(calls[0]!.body).toMatchObject({ state: 'failure', context: 'flakeprint', target_url: 'https://run' });
    expect(calls[0]!.body.description).toHaveLength(140);
  });

  it('waits out 429 / retry-after and retries', async () => {
    const { api, calls, slept } = mockGitHub([], { failFirst: 2 });
    await upsertStickyComment(api, 'acme/app', 7, body);
    expect(slept).toEqual([1000, 1000]);
    expect(calls.filter((c) => c.method === 'GET')).toHaveLength(3);
  });

  it('computes delays from rate-limit headers and does not retry plain 4xx', () => {
    const h = (o: Record<string, string>) => new Headers(o);
    expect(retryDelay({ status: 403, headers: h({ 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 5) }) }, 0)).toBeGreaterThan(3000);
    expect(retryDelay({ status: 403, headers: h({}) }, 0)).toBeUndefined();
    expect(retryDelay({ status: 404, headers: h({}) }, 0)).toBeUndefined();
    expect(retryDelay({ status: 502, headers: h({}) }, 2)).toBe(2000);
    expect(retryDelay({ status: 429, headers: h({ 'retry-after': '999' }) }, 0)).toBe(60_000);
  });
});
