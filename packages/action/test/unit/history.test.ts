import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildResults, countResults, encodeShard, jobKey, parseJUnitXml, settingsKey, shardPath } from '@flakeprint/core';
import type { AttemptShard, TestSettings } from '@flakeprint/core';
import { HistoryStore, ReadOnlyError, scrub } from '../../src/history.ts';
import { bareRemote, installRejectHook, remoteCommitCount, remoteFiles, tmp } from './gitfixture.ts';

const SHA = '0123456789abcdef0123456789abcdef01234567';

function makeShard(runId: number, attempt: number, leg = 'a'): AttemptShard {
  const settings: TestSettings = { workflow: 'ci.yml', job: 'test', os: 'Linux', arch: 'X64', matrix: { leg } };
  const results = buildResults([parseJUnitXml(`<testsuite name="s"><testcase classname="c" name="t${leg}"/></testsuite>`)]);
  return {
    attempt: {
      schema: 'flakeprint.attempt/v1', detectorVersion: 't', repo: 'acme/app', sha: SHA, ref: 'refs/heads/main', event: 'push',
      runId: String(runId), runAttempt: attempt, workflow: 'ci.yml', job: 'test', jobKey: jobKey(settings), settings,
      settingsKey: settingsKey(settings), links: { run: 'r', attempt: 'a' }, testOutcome: 'success',
      recordedAt: '2026-11-27T10:00:00.000Z', counts: countResults(results), reports: [],
    },
    results,
  };
}

const store = (url: string, extra: Partial<ConstructorParameters<typeof HistoryStore>[0]> = {}) =>
  new HistoryStore({ dir: join(tmp(), 'w'), remoteUrl: url, branch: 'flakeprint-data', sleep: async () => {}, ...extra });

describe('HistoryStore', () => {
  it('creates the data branch on first write and reads it back', async () => {
    const remote = bareRemote();
    const s = store(remote.url);
    await s.init();
    expect(s.branchExists).toBe(false);
    const shard = makeShard(1, 1);
    const path = shardPath(shard.attempt);
    const w = await s.writeShard(path, encodeShard(shard), 'rec');
    expect(w.status).toBe('written');
    expect(remoteFiles(remote.path)).toEqual([path]);

    const reader = store(remote.url);
    await reader.init();
    const { shards } = await reader.loadShards(SHA, 10);
    expect(shards).toEqual([shard]);
  });

  it('is idempotent: recording the same attempt twice writes once', async () => {
    const remote = bareRemote();
    const shard = makeShard(2, 1);
    const path = shardPath(shard.attempt);
    for (let i = 0; i < 2; i++) {
      const s = store(remote.url);
      await s.init();
      const w = await s.writeShard(path, encodeShard(shard), 'rec');
      expect(w.status).toBe(i === 0 ? 'written' : 'exists');
    }
    expect(remoteCommitCount(remote.path)).toBe(1);
  });

  it('concurrent writers (12 parallel jobs) never lose a shard', async () => {
    const remote = bareRemote();
    const shards = Array.from({ length: 12 }, (_, i) => makeShard(100, 1, `leg${i}`));
    const results = await Promise.all(
      shards.map(async (sh) => {
        const s = store(remote.url, { sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 50))) });
        await s.init();
        return s.writeShard(shardPath(sh.attempt), encodeShard(sh), 'rec', 30, 20);
      }),
    );
    expect(results.every((r) => r.status === 'written')).toBe(true);
    const files = remoteFiles(remote.path);
    expect(files.sort()).toEqual(shards.map((sh) => shardPath(sh.attempt)).sort());
    expect(remoteCommitCount(remote.path)).toBe(12);
    // At least one writer must have hit a race and retried, otherwise this test proves nothing.
    expect(Math.max(...results.map((r) => r.attempts))).toBeGreaterThan(1);
  }, 60_000);

  it('a rejected push (protected branch / no permission) is a ReadOnlyError, not retried', async () => {
    const remote = bareRemote();
    installRejectHook(remote.path, 'GH006: Protected branch update failed for refs/heads/flakeprint-data.');
    const s = store(remote.url);
    await s.init();
    const shard = makeShard(3, 1);
    await expect(s.writeShard(shardPath(shard.attempt), encodeShard(shard), 'rec')).rejects.toBeInstanceOf(ReadOnlyError);
  });

  it('never writes the token to disk or into the remote URL', async () => {
    const remote = bareRemote();
    const token = 'ghs_THISISAFAKETOKENVALUE1234567890abcd';
    const s = store(remote.url, { token });
    await s.init();
    const shard = makeShard(4, 1);
    await s.writeShard(shardPath(shard.attempt), encodeShard(shard), 'rec');
    const dir = (s as unknown as { opts: { dir: string } }).opts.dir;
    const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
    for (const f of walk(join(dir, '.git'))) expect(readFileSync(f).includes(token), f).toBe(false);
    expect(() => new HistoryStore({ dir, remoteUrl: 'https://x:y@github.com/a/b.git', branch: 'b' })).toThrow(/credentials/);
  });

  it('refuses unsafe branch names and non-shard paths', async () => {
    expect(() => store('file:///x', { branch: '--upload-pack=evil' })).toThrow(/invalid data branch/);
    expect(() => store('file:///x', { branch: 'a/../b' })).toThrow(/invalid data branch/);
    const remote = bareRemote();
    const s = store(remote.url);
    await s.init();
    await expect(s.writeShard('.github/workflows/evil.yml', Buffer.from('x'), 'm')).rejects.toThrow(/non-shard/);
  });

  it('scrub removes credentials from git output', () => {
    expect(scrub('fatal: AUTHORIZATION: basic eC1hY2Nlc3M= failed https://user:tok@github.com/x')).toBe('fatal: AUTHORIZATION: *** failed https://***@github.com/x');
  });
});
