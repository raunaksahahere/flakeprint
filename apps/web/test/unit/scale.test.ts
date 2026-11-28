import { describe, expect, it } from 'vitest';
import { encodeShard, encodeSnapshot } from '@flakeprint/core';
import type { AttemptShard } from '@flakeprint/core';
import { GitHubClient, clearGitHubCaches, health, retryDelay } from '@/lib/github';
import { listShardRefs, loadAllShards } from '@/features/runs/runview';

function shard(runId: number): AttemptShard {
  const settings = { workflow: 'ci.yml', job: 't', os: 'Linux', arch: 'X64' };
  return {
    attempt: {
      schema: 'flakeprint.attempt/v1', detectorVersion: 't', repo: 'a/b', sha: 'a'.repeat(40), ref: 'refs/heads/main', event: 'push', runId: String(runId), runAttempt: 1,
      workflow: 'ci.yml', job: 't', jobKey: 'j_abc', settings, settingsKey: 's_x', links: { run: 'r', attempt: 'a' }, testOutcome: 'success',
      recordedAt: '2026-11-01T00:00:00Z', counts: { total: 0, passed: 0, failed: 0, error: 0, skipped: 0 }, reports: [],
    },
    results: [],
  };
}

describe('GitHub client resilience', () => {
  it('retries a 429 with retry-after, then succeeds', async () => {
    clearGitHubCaches();
    let n = 0;
    const f = (async () => (++n === 1 ? new Response('{}', { status: 429, headers: { 'retry-after': '0.01' } }) : Response.json({ login: 'u' }))) as unknown as typeof fetch;
    const gh = new GitHubClient('tok', 'https://api.test', f);
    const before = health.retries;
    expect((await gh.getUser()).login).toBe('u');
    expect(n).toBe(2);
    expect(health.retries).toBe(before + 1);
  });

  it('does not wait an hour for a rate-limit reset; fails with a clear message', async () => {
    clearGitHubCaches();
    const reset = String(Math.floor(Date.now() / 1000) + 3600);
    const f = (async () => new Response('{"message":"API rate limit exceeded"}', { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset } })) as unknown as typeof fetch;
    await expect(new GitHubClient('tok', 'https://api.test', f).getUser()).rejects.toThrow(/rate limit reached/);
    expect(health.rateLimit?.remaining).toBe(0);
    expect(retryDelay({ status: 404, headers: new Headers() }, 0)).toBeUndefined();
  });

  it('walks the tree month by month when the recursive listing is truncated, and reads snapshots', async () => {
    clearGitHubCaches();
    const s1 = Buffer.from(encodeShard(shard(1))).toString('base64');
    const snap = Buffer.from(encodeSnapshot([shard(0)])).toString('base64');
    const routes: Record<string, unknown> = {
      '/repos/o/r/git/trees/flakeprint-data?recursive=1': { tree: [], truncated: true },
      '/repos/o/r/git/trees/flakeprint-data': { tree: [{ path: 'runs', type: 'tree', sha: 'T_RUNS' }, { path: 'snapshots', type: 'tree', sha: 'T_SNAP' }] },
      '/repos/o/r/git/trees/T_RUNS': { tree: [{ path: '2026', type: 'tree', sha: 'T_2026' }] },
      '/repos/o/r/git/trees/T_2026': { tree: [{ path: '11', type: 'tree', sha: 'T_11' }] },
      '/repos/o/r/git/trees/T_11?recursive=1': { tree: [{ path: `${'a'.repeat(40)}`, type: 'tree', sha: 'x' }, { path: `${'a'.repeat(40)}/1-1-j_abc.ndjson.gz`, type: 'blob', sha: 'B1' }], truncated: false },
      '/repos/o/r/git/trees/T_SNAP': { tree: [{ path: '2026', type: 'tree', sha: 'S_2026' }] },
      '/repos/o/r/git/trees/S_2026': { tree: [{ path: '10.ndjson.gz', type: 'blob', sha: 'B_SNAP' }] },
      '/repos/o/r/git/blobs/B1': { content: s1, encoding: 'base64' },
      '/repos/o/r/git/blobs/B_SNAP': { content: snap, encoding: 'base64' },
    };
    const f = (async (url: string) => {
      const path = url.replace('https://api.test', '');
      return path in routes ? Response.json(routes[path]) : new Response('{"message":"nf"}', { status: 404 });
    }) as unknown as typeof fetch;
    const gh = new GitHubClient('tok', 'https://api.test', f);
    const listed = (await listShardRefs(gh, 'o', 'r', 'flakeprint-data'))!;
    expect(listed.truncated).toBe(false);
    expect(listed.refs.map((r) => r.path)).toEqual([`runs/2026/11/${'a'.repeat(40)}/1-1-j_abc.ndjson.gz`]);
    expect(listed.snapshots.map((s) => s.path)).toEqual(['snapshots/2026/10.ndjson.gz']);
    const all = (await loadAllShards(gh, 'o', 'r', 'flakeprint-data'))!;
    expect(all.shards.map((s) => s.attempt.runId).sort()).toEqual(['0', '1']);
  });
});
