import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildResults, countResults, encodeShard, jobKey, parseJUnitXml, settingsKey, shardPath } from '@flakeprint/core';
import type { AttemptShard, TestSettings } from '@flakeprint/core';
import { HistoryStore } from '../../src/history.ts';
import { bareRemote, remoteCommitCount, remoteFiles, tmp } from './gitfixture.ts';

const settings: TestSettings = { workflow: 'ci.yml', job: 'test', os: 'Linux', arch: 'X64' };
function mk(runId: number, recordedAt: string, sha = runId.toString(16).padStart(40, '0')): AttemptShard {
  const results = buildResults([parseJUnitXml(`<testsuite name="s"><testcase classname="c" name="keep"/><testcase classname="c" name="secret-test"/></testsuite>`)]);
  return {
    attempt: {
      schema: 'flakeprint.attempt/v1', detectorVersion: 't', repo: 'acme/app', sha, ref: 'refs/heads/main', event: 'push',
      runId: String(runId), runAttempt: 1, workflow: 'ci.yml', job: 'test', jobKey: jobKey(settings), settings,
      settingsKey: settingsKey(settings), links: { run: 'r', attempt: 'a' }, testOutcome: 'success', recordedAt, counts: countResults(results), reports: [],
    },
    results,
  };
}
const store = (url: string, extra: Partial<ConstructorParameters<typeof HistoryStore>[0]> = {}) =>
  new HistoryStore({ dir: join(tmp(), 'w'), remoteUrl: url, branch: 'flakeprint-data', sleep: async () => {}, ...extra });

async function seed(url: string, shards: AttemptShard[]) {
  const s = store(url);
  await s.init();
  for (const x of shards) await s.writeShard(shardPath(x.attempt), encodeShard(x), 'rec');
}

describe('compaction, retention and deletion', () => {
  const sep = mk(1, '2026-09-10T00:00:00.000Z');
  const oct1 = mk(2, '2026-10-05T00:00:00.000Z');
  const oct2 = mk(3, '2026-10-20T00:00:00.000Z');
  const nov = mk(4, '2026-11-20T00:00:00.000Z');
  const now = new Date('2026-11-28T00:00:00.000Z');

  it('rolls finished months into snapshots, keeps the current month, and reads history the same', async () => {
    const remote = bareRemote();
    await seed(remote.url, [sep, oct1, oct2, nov]);
    const before = store(remote.url);
    await before.init();
    const loadedBefore = await before.loadShards(nov.attempt.sha, 200);

    const s = store(remote.url);
    await s.init();
    const r = await s.compact({ now });
    expect(r.compactedShards).toBe(3);
    expect(r.snapshots.sort()).toEqual(['snapshots/2026/09.ndjson.gz', 'snapshots/2026/10.ndjson.gz']);
    expect(remoteFiles(remote.path).sort()).toEqual([shardPath(nov.attempt), 'snapshots/2026/09.ndjson.gz', 'snapshots/2026/10.ndjson.gz'].sort());

    const after = store(remote.url);
    await after.init();
    const loaded = await after.loadShards(nov.attempt.sha, 200);
    const ids = (x: { shards: AttemptShard[] }) => x.shards.map((y) => y.attempt.runId).sort();
    expect(ids(loaded)).toEqual(ids(loadedBefore));
    expect(ids(loaded)).toEqual(['1', '2', '3', '4']);

    // Idempotent: running it again changes nothing.
    const again = store(remote.url);
    await again.init();
    const commits = remoteCommitCount(remote.path);
    expect((await again.compact({ now })).compactedShards).toBe(0);
    expect(remoteCommitCount(remote.path)).toBe(commits);
  });

  it('merges into an existing snapshot when late shards arrive', async () => {
    const remote = bareRemote();
    await seed(remote.url, [oct1]);
    const s = store(remote.url);
    await s.init();
    await s.compact({ now });
    await seed(remote.url, [oct2]);
    const s2 = store(remote.url);
    await s2.init();
    await s2.compact({ now });
    const r = store(remote.url);
    await r.init();
    expect((await r.readSnapshot('snapshots/2026/10.ndjson.gz')).map((x) => x.attempt.runId)).toEqual(['2', '3']);
  });

  it('expires data past retention', async () => {
    const remote = bareRemote();
    await seed(remote.url, [sep, oct1, nov]);
    const s = store(remote.url);
    await s.init();
    const r = await s.compact({ now, retentionDays: 45 });
    expect(r.expired).toHaveLength(1);
    expect(remoteFiles(remote.path).some((p) => p.includes('/09/') || p.includes('2026/09'))).toBe(false);
  });

  it('deletes a test everywhere and can squash branch history', async () => {
    const remote = bareRemote();
    await seed(remote.url, [oct1, nov]);
    const s = store(remote.url);
    await s.init();
    const r = await s.compact({ now, deletion: { tests: ['*secret-test'] } });
    expect(r.removedResults).toBe(2);
    await s.squashHistory();
    expect(remoteCommitCount(remote.path)).toBe(1);
    const all = store(remote.url);
    await all.init();
    const { shards, snapshots } = await all.loadAll();
    const ids = [...shards.values(), ...[...snapshots.values()].flat()].flatMap((x) => x.results.map((y) => y.testId));
    expect(ids.length).toBe(2);
    expect(ids.some((i) => i.includes('secret'))).toBe(false);
    const log = execFileSync('git', ['--git-dir', remote.path, 'log', '--all', '--format=%H'], { encoding: 'utf8' }).trim().split('\n');
    expect(log).toHaveLength(1);
  });

  it('partial clone: writes and reads without checking out every blob', async () => {
    const remote = bareRemote();
    execFileSync('git', ['--git-dir', remote.path, 'config', 'uploadpack.allowFilter', 'true']);
    execFileSync('git', ['--git-dir', remote.path, 'config', 'uploadpack.allowAnySHA1InWant', 'true']);
    await seed(remote.url, [oct1, oct2]);
    const s = store(remote.url, { partialClone: true });
    await s.init();
    const w = await s.writeShard(shardPath(nov.attempt), encodeShard(nov), 'rec');
    expect(w.status).toBe('written');
    expect(remoteFiles(remote.path)).toHaveLength(3);
    const r = store(remote.url, { partialClone: true });
    await r.init();
    expect((await r.loadShards(nov.attempt.sha, 200)).shards).toHaveLength(3);
    expect((await r.writeShard(shardPath(nov.attempt), encodeShard(nov), 'rec')).status).toBe('exists');
  });
});
