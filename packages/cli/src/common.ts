import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { glob, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import {
  DETECTOR_VERSION,
  buildResults,
  countResults,
  decodeShard,
  decodeSnapshot,
  detectCi,
  encodeShard,
  jobKey,
  parseConfig,
  parseReport,
  parseShardPath,
  parseSnapshotPath,
  settingsKey,
  shardPath,
} from '@flakeprint/core';
import type { AttemptRecord, AttemptShard, CiContext, FlakeprintConfig, ParsedReport, TestSettings, TestStepOutcome } from '@flakeprint/core';
import { HistoryStore } from '../../action/src/history.ts';

export const out = (s = '') => process.stdout.write(s + '\n');
export const err = (s: string) => process.stderr.write(s + '\n');

export class UsageError extends Error {
  override name = 'UsageError';
}

export function gitOut(args: string[], cwd = process.cwd()): string | undefined {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return undefined;
  }
}

/** "owner/repo" from a GitHub-ish remote URL. */
export function repoFromRemote(url: string | undefined): string | undefined {
  const m = /[:/]([^/:]+\/[^/]+?)(?:\.git)?\/?$/.exec(url ?? '');
  return m?.[1];
}

export function context(cwd = process.cwd()): CiContext {
  const remote = gitOut(['remote', 'get-url', 'origin'], cwd);
  const branch = gitOut(['rev-parse', '--abbrev-ref', 'HEAD'], cwd);
  const sha = gitOut(['rev-parse', 'HEAD'], cwd);
  return detectCi(process.env, { ...(sha ? { sha } : {}), ...(branch ? { ref: `refs/heads/${branch}` } : {}), ...(repoFromRemote(remote) ? { repo: repoFromRemote(remote)! } : {}) });
}

export async function loadConfig(cwd = process.cwd()): Promise<{ config: FlakeprintConfig; errors: string[]; found: boolean }> {
  const text = await readFile(join(cwd, '.flakeprint.yml'), 'utf8').catch(() => undefined);
  return { ...parseConfig(text), found: text !== undefined };
}

/** Expand globs (Node's fs glob), newest-first order irrelevant: sorted for determinism. */
export async function expand(patterns: string[], cwd = process.cwd()): Promise<string[]> {
  const files = new Set<string>();
  for (const p of patterns) {
    if (existsSync(resolve(cwd, p)) && (await stat(resolve(cwd, p))).isFile()) {
      files.add(resolve(cwd, p));
      continue;
    }
    for await (const f of glob(p, { cwd, exclude: (x: string) => /(^|\/)(node_modules|\.git)(\/|$)/.test(x) })) files.add(resolve(cwd, String(f)));
  }
  return [...files].sort();
}

export async function readReports(files: string[], cwd = process.cwd()): Promise<{ reports: ParsedReport[]; warnings: string[] }> {
  const reports: ParsedReport[] = [];
  const warnings: string[] = [];
  for (const f of files) {
    const rel = relative(cwd, f).replace(/\\/g, '/');
    try {
      const r = parseReport(await readFile(f, 'utf8'), rel);
      for (const w of r.warnings) warnings.push(`${rel}: ${w}`);
      reports.push(r);
    } catch (e) {
      warnings.push(`${rel}: ${(e as Error).message}`);
    }
  }
  return { reports, warnings };
}

export function buildShard(reports: ParsedReport[], ctx: CiContext, o: { extra?: string; testOutcome?: TestStepOutcome; files: string[]; cwd?: string }): AttemptShard {
  const results = buildResults(reports, { workspace: o.cwd ?? process.cwd() });
  const settings: TestSettings = { workflow: ctx.workflow, job: ctx.job, os: ctx.os, arch: ctx.arch, ...(o.extra ? { extra: o.extra } : {}) };
  const counts = countResults(results);
  const attempt: AttemptRecord = {
    schema: 'flakeprint.attempt/v1',
    detectorVersion: DETECTOR_VERSION,
    repo: ctx.repo,
    sha: /^[0-9a-f]{7,64}$/i.test(ctx.sha) ? ctx.sha.toLowerCase() : '0'.repeat(40),
    ref: ctx.ref,
    event: ctx.event,
    runId: ctx.runId,
    runAttempt: ctx.runAttempt,
    workflow: ctx.workflow,
    job: ctx.job,
    jobKey: jobKey(settings),
    settings,
    settingsKey: settingsKey(settings),
    links: ctx.links,
    testOutcome: o.testOutcome ?? (counts.failed + counts.error > 0 ? 'failure' : 'success'),
    recordedAt: new Date().toISOString(),
    counts,
    reports: o.files.map((f) => relative(o.cwd ?? process.cwd(), f).replace(/\\/g, '/')),
    env: { branch: ctx.ref.replace(/^refs\/heads\//, ''), toolVersions: { node: process.versions.node, ci: ctx.provider } },
  };
  if (ctx.prNumber !== undefined) attempt.prNumber = ctx.prNumber;
  return { attempt, results };
}

/** Local history directory using the same layout as the data branch. */
export async function readLocalHistory(dir: string): Promise<AttemptShard[]> {
  const shards: AttemptShard[] = [];
  if (!existsSync(dir)) return shards;
  for (const e of await readdir(dir, { recursive: true })) {
    const rel = String(e).replace(/\\/g, '/');
    if (parseShardPath(rel)) shards.push(decodeShard(await readFile(join(dir, rel))));
    else if (parseSnapshotPath(rel)) shards.push(...decodeSnapshot(await readFile(join(dir, rel))));
  }
  return shards;
}

export async function writeLocalShard(dir: string, shard: AttemptShard): Promise<string> {
  const p = shardPath(shard.attempt);
  const abs = join(dir, p);
  await mkdir(dirname(abs), { recursive: true });
  await writeFile(abs, encodeShard(shard));
  return p;
}

export function token(): string | undefined {
  return process.env.FLAKEPRINT_TOKEN || process.env.GITHUB_TOKEN || process.env.GH_TOKEN || undefined;
}

export function remoteUrl(flag: string | undefined, cwd = process.cwd()): string {
  const url = flag ?? gitOut(['remote', 'get-url', 'origin'], cwd);
  if (!url) throw new UsageError('no --remote given and no git remote "origin"');
  // ssh → https so the token header works; credentials are never put in the URL.
  const ssh = /^git@([^:]+):(.+)$/.exec(url);
  return ssh ? `https://${ssh[1]}/${ssh[2]}` : url.replace(/\/\/[^/@]+@/, '//');
}

export async function withRemote<T>(url: string, branch: string, fn: (store: HistoryStore) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'flakeprint-cli-'));
  const t = token();
  const store = new HistoryStore({ dir: join(dir, 'w'), remoteUrl: url, branch, ...(t ? { token: t } : {}), log: (m) => err(m) });
  try {
    await store.init();
    return await fn(store);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** History from --history dir, or from the data branch of --remote/origin. */
export async function loadHistory(o: { history?: string; remote?: string; branch: string; useRemote: boolean }): Promise<AttemptShard[]> {
  if (o.useRemote) {
    return withRemote(remoteUrl(o.remote), o.branch, async (s) => {
      const { shards, snapshots } = await s.loadAll();
      return [...shards.values(), ...[...snapshots.values()].flat()];
    });
  }
  return readLocalHistory(o.history ?? '.flakeprint/history');
}

export function table(head: string[], rows: Array<Array<string | number>>): string {
  const w = head.map((h, i) => Math.max(h.length, ...rows.map((r) => String(r[i] ?? '').length)));
  const line = (r: Array<string | number>) => r.map((c, i) => String(c ?? '').padEnd(w[i]!)).join('  ').trimEnd();
  return [line(head), w.map((n) => '-'.repeat(n)).join('  '), ...rows.map(line)].join('\n');
}
