import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { applyDeletion, decodeShard, encodeShard, decodeSnapshot, encodeSnapshot, parseShardPath, parseSnapshotPath, planCompaction } from '@flakeprint/core';
import type { AttemptShard, DeletionFilter } from '@flakeprint/core';
import { git } from './git.ts';
import type { GitOptions } from './git.ts';

/** The token cannot push (fork PR, read-only token, protected branch). Not retried. */
export class ReadOnlyError extends Error {
  override name = 'ReadOnlyError';
}

export interface HistoryStoreOptions {
  /** Local scratch directory (created; must not be the user's checkout). */
  dir: string;
  /** e.g. https://github.com/owner/repo.git (no credentials in the URL). */
  remoteUrl: string;
  branch: string;
  /** Sent as an HTTP Authorization header via env config — never written to disk or argv. */
  token?: string;
  author?: { name: string; email: string };
  log?: (msg: string) => void;
  sleep?: (ms: number) => Promise<void>;
  /** Fetch trees only (`--filter=blob:none`) and pull blobs on demand. Falls back to a normal fetch. */
  partialClone?: boolean;
}

export interface CompactResult {
  snapshots: string[];
  compactedShards: number;
  expired: string[];
  removedAttempts: number;
  removedResults: number;
  commit?: string;
  pushAttempts: number;
}

export type WriteStatus = 'written' | 'exists';

export interface WriteResult {
  status: WriteStatus;
  path: string;
  attempts: number;
  commit?: string;
}

const AUTH_ERRORS = /(403|401|Permission to .* denied|not allowed to push|Authentication failed|could not read Username|protected branch|GH006|GH013|refusing to allow|Write access to repository not granted)/i;
const RACE_ERRORS = /(\[rejected\].*\((?:fetch first|non-fast-forward|stale info)\)|non-fast-forward|fetch first|cannot lock ref|failed to update ref|incorrect old value)/i;

/** Non-shard files the Action may write to the data branch. */
const EXTRA_PATH = /^(badge\.json|capsules\/[0-9a-f]{8,32}\/[0-9a-f]{12}-cap_[0-9a-f]{16}\.json)$/;

const DEFAULT_AUTHOR = { name: 'flakeprint[bot]', email: 'flakeprint-bot@users.noreply.github.com' };

/**
 * Append-only history on a dedicated branch. Every recording is a new, uniquely named file, so a
 * push race is resolved by re-fetching, re-applying the one new file and pushing again — there is
 * never a content conflict to merge.
 */
export class HistoryStore {
  private readonly opts: Required<Pick<HistoryStoreOptions, 'dir' | 'remoteUrl' | 'branch' | 'author'>> & HistoryStoreOptions;
  private readonly cfg: Record<string, string>;
  /** Whether the data branch exists on the remote (after the last fetch). */
  branchExists = false;
  private partialOk = true;

  constructor(opts: HistoryStoreOptions) {
    if (/\/\/[^/]*@/.test(opts.remoteUrl)) throw new Error('remoteUrl must not contain credentials');
    if (!/^[A-Za-z0-9._/-]+$/.test(opts.branch) || opts.branch.includes('..') || opts.branch.startsWith('-')) {
      throw new Error(`invalid data branch name: ${opts.branch}`);
    }
    this.opts = { author: DEFAULT_AUTHOR, ...opts };
    this.cfg = {
      'user.name': this.opts.author.name,
      'user.email': this.opts.author.email,
      'commit.gpgsign': 'false',
      'core.hooksPath': '/dev/null',
      'advice.detachedHead': 'false',
      'init.defaultBranch': 'flakeprint-tmp',
    };
    if (opts.token) {
      const basic = Buffer.from(`x-access-token:${opts.token}`, 'utf8').toString('base64');
      this.cfg[`http.${new URL(opts.remoteUrl).origin}/.extraheader`] = `AUTHORIZATION: basic ${basic}`;
    }
  }

  private run(args: string[], extra: Partial<GitOptions> = {}) {
    return git(args, { cwd: this.opts.dir, config: this.cfg, ...extra });
  }

  private async must(args: string[], extra: Partial<GitOptions> = {}) {
    const r = await this.run(args, extra);
    if (r.code !== 0) throw new Error(`git ${args[0]} failed (${r.code}): ${scrub(r.stderr)}`);
    return r;
  }

  private log(msg: string) {
    this.opts.log?.(msg);
  }

  /** Create the scratch repo and fetch the latest data branch tip (shallow). */
  async init(): Promise<void> {
    await mkdir(this.opts.dir, { recursive: true });
    await this.must(['init', '--quiet']);
    const hasRemote = await this.run(['remote', 'get-url', 'origin']);
    if (hasRemote.code !== 0) await this.must(['remote', 'add', 'origin', this.opts.remoteUrl]);
    await this.fetch();
  }

  /** Fetch the branch tip and check it out. Returns false when the branch does not exist yet. */
  async fetch(): Promise<boolean> {
    const ref = `refs/remotes/origin/${this.opts.branch}`;
    const args = ['fetch', '--quiet', '--no-tags', '--depth=1', 'origin', `+refs/heads/${this.opts.branch}:${ref}`];
    let r = await this.run(this.opts.partialClone && this.partialOk ? [...args.slice(0, 3), '--filter=blob:none', ...args.slice(3)] : args);
    if (r.code !== 0 && this.opts.partialClone && this.partialOk && /filter|promisor|not support/i.test(r.stderr)) {
      this.log('partial clone not supported by the remote; falling back to a full shallow fetch');
      this.partialOk = false;
      r = await this.run(args);
    }
    if (r.code !== 0) {
      if (/couldn't find remote ref|could not find remote ref|not our ref/i.test(r.stderr)) {
        this.branchExists = false;
        // Start (or restart) an orphan branch with an empty tree.
        await this.must(['checkout', '--quiet', '--orphan', 'flakeprint-work']).catch(async () => {
          await this.must(['checkout', '--quiet', '--detach']);
          await this.must(['checkout', '--quiet', '--orphan', 'flakeprint-work-' + Date.now()]);
        });
        await this.run(['rm', '-r', '-q', '--cached', '--ignore-unmatch', '.']);
        return false;
      }
      if (AUTH_ERRORS.test(r.stderr)) throw new ReadOnlyError(`cannot read ${this.opts.branch}: ${scrub(r.stderr)}`);
      throw new Error(`git fetch failed: ${scrub(r.stderr)}`);
    }
    this.branchExists = true;
    if (this.opts.partialClone && this.partialOk) {
      // Move HEAD without checking files out: blobs are fetched lazily, only for what we read.
      await this.must(['symbolic-ref', 'HEAD', 'refs/heads/flakeprint-work']);
      await this.must(['update-ref', 'refs/heads/flakeprint-work', ref]);
      await this.must(['read-tree', 'HEAD']);
    } else {
      await this.must(['checkout', '--quiet', '--force', '-B', 'flakeprint-work', ref]);
    }
    return true;
  }

  /** All shard paths on the data branch tip. */
  async listShards(): Promise<string[]> {
    return (await this.listAll()).filter((p) => parseShardPath(p) !== undefined);
  }

  /** All snapshot paths on the data branch tip. */
  async listSnapshots(): Promise<string[]> {
    return (await this.listAll()).filter((p) => parseSnapshotPath(p) !== undefined);
  }

  private async listAll(): Promise<string[]> {
    if (!this.branchExists) return [];
    const r = await this.must(['ls-tree', '-r', '--name-only', 'HEAD', '--', 'runs', 'snapshots']);
    return r.stdout.toString('utf8').split('\n').filter(Boolean);
  }

  async readSnapshot(path: string): Promise<AttemptShard[]> {
    const r = await this.must(['cat-file', 'blob', `HEAD:${path}`]);
    return decodeSnapshot(r.stdout);
  }

  async readShard(path: string): Promise<AttemptShard> {
    const r = await this.must(['cat-file', 'blob', `HEAD:${path}`]);
    return decodeShard(r.stdout);
  }

  /** Read shards for one commit plus up to `historyLimit` most recent shards of other commits. */
  async loadShards(sha: string, historyLimit: number): Promise<{ shards: AttemptShard[]; skipped: string[] }> {
    const paths = await this.listShards();
    const lower = sha.toLowerCase();
    const same = paths.filter((p) => parseShardPath(p)!.sha === lower);
    const others = paths
      .filter((p) => parseShardPath(p)!.sha !== lower)
      .sort((a, b) => {
        const ra = BigInt(parseShardPath(a)!.runId);
        const rb = BigInt(parseShardPath(b)!.runId);
        return ra === rb ? a.localeCompare(b) : ra < rb ? -1 : 1;
      })
      .slice(-Math.max(0, historyLimit));
    const shards: AttemptShard[] = [];
    const skipped: string[] = [];
    // Snapshots hold older, compacted months: keep only this commit's attempts plus the newest history.
    const snapHistory: AttemptShard[] = [];
    for (const p of await this.listSnapshots()) {
      try {
        for (const s of await this.readSnapshot(p)) (s.attempt.sha.toLowerCase() === lower ? shards : snapHistory).push(s);
      } catch (e) {
        skipped.push(`${p}: ${(e as Error).message}`);
      }
    }
    const room = Math.max(0, historyLimit - others.length);
    snapHistory.sort((a, b) => (BigInt(a.attempt.runId) < BigInt(b.attempt.runId) ? -1 : 1));
    shards.push(...snapHistory.slice(snapHistory.length - room));
    for (const p of [...others, ...same]) {
      try {
        shards.push(await this.readShard(p));
      } catch (e) {
        skipped.push(`${p}: ${(e as Error).message}`);
      }
    }
    return { shards, skipped };
  }

  private async pathExists(path: string): Promise<boolean> {
    if (!(await this.hasHead())) return false;
    // ls-tree reads trees only, so it never triggers a lazy blob fetch in a partial clone.
    const r = await this.run(['ls-tree', '--name-only', 'HEAD', '--', path]);
    return r.code === 0 && r.stdout.toString('utf8').trim() === path;
  }

  /** Read every shard and snapshot (for compaction and deletion). */
  async loadAll(): Promise<{ shards: Map<string, AttemptShard>; snapshots: Map<string, AttemptShard[]> }> {
    const shards = new Map<string, AttemptShard>();
    const snapshots = new Map<string, AttemptShard[]>();
    for (const p of await this.listShards()) shards.set(p, await this.readShard(p));
    for (const p of await this.listSnapshots()) snapshots.set(p, await this.readSnapshot(p));
    return { shards, snapshots };
  }

  /**
   * Roll old monthly shards into snapshots, expire data past retention, and apply deletions — all
   * in one commit. On a push race the whole plan is recomputed from the fresh tip, so shards that
   * other jobs wrote meanwhile are never lost.
   */
  async compact(o: { now?: Date; graceDays?: number; retentionDays?: number; deletion?: DeletionFilter; maxAttempts?: number }): Promise<CompactResult> {
    const sleep = this.opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const max = o.maxAttempts ?? 6;
    let last = '';
    for (let attempt = 1; attempt <= max; attempt++) {
      if (attempt > 1) {
        await sleep(Math.round(400 * 2 ** (attempt - 2) * (0.5 + Math.random())));
        await this.fetch();
      }
      if (!this.branchExists) return { snapshots: [], compactedShards: 0, expired: [], removedAttempts: 0, removedResults: 0, pushAttempts: attempt };
      const all = await this.listAll();
      const plan = planCompaction(all, o.now ?? new Date(), { ...(o.graceDays !== undefined ? { graceDays: o.graceDays } : {}), ...(o.retentionDays !== undefined ? { retentionDays: o.retentionDays } : {}) });
      const del = o.deletion && (o.deletion.tests?.length || o.deletion.runs?.length || o.deletion.shas?.length) ? o.deletion : undefined;
      const removes = new Set<string>(plan.expire);
      const writes = new Map<string, Buffer>();
      let removedAttempts = 0;
      let removedResults = 0;
      const touched = new Map<string, AttemptShard[]>();
      for (const [snap, paths] of plan.compact) {
        const existing = all.includes(snap) ? await this.readSnapshot(snap) : [];
        const add = await Promise.all(paths.map((p) => this.readShard(p)));
        touched.set(snap, [...existing, ...add]);
        for (const p of paths) removes.add(p);
      }
      if (del) {
        for (const p of all) {
          if (removes.has(p)) continue;
          if (parseSnapshotPath(p) && !touched.has(p)) touched.set(p, await this.readSnapshot(p));
          if (parseShardPath(p)) {
            const r = applyDeletion([await this.readShard(p)], del);
            removedAttempts += r.removedAttempts;
            removedResults += r.removedResults;
            if (!r.shards.length) removes.add(p);
            else if (r.removedResults) {
              // Rewriting a shard keeps its path; content changes only by dropping results.
              writes.set(p, encodeShard(r.shards[0]!));
            }
          }
        }
      }
      for (const [snap, list] of touched) {
        let keep = list;
        if (del) {
          const r = applyDeletion(list, del);
          removedAttempts += r.removedAttempts;
          removedResults += r.removedResults;
          keep = r.shards;
        }
        if (keep.length) writes.set(snap, encodeSnapshot(keep));
        else removes.add(snap);
      }
      const compactedShards = [...plan.compact.values()].reduce((t, l) => t + l.length, 0);
      if (!writes.size && !removes.size) return { snapshots: [], compactedShards: 0, expired: [], removedAttempts, removedResults, pushAttempts: attempt };
      for (const p of removes) await this.must(['rm', '--quiet', '--cached', '--ignore-unmatch', '--', p]);
      for (const [p, buf] of writes) {
        const abs = join(this.opts.dir, p);
        await mkdir(dirname(abs), { recursive: true });
        await writeFile(abs, buf);
        await this.must(['add', '--', p]);
      }
      const msg = `flakeprint: compact ${compactedShards} shard(s) into ${plan.compact.size} snapshot(s)${plan.expire.length ? `, expire ${plan.expire.length}` : ''}${del ? `, delete ${removedAttempts} attempt(s)/${removedResults} result(s)` : ''}`;
      await this.must(['commit', '--quiet', '--no-verify', '--allow-empty', '-m', msg]);
      const push = await this.run(['push', '--quiet', '--porcelain', 'origin', `HEAD:refs/heads/${this.opts.branch}`]);
      if (push.code === 0) {
        const head = (await this.must(['rev-parse', 'HEAD'])).stdout.toString('utf8').trim();
        return { snapshots: [...writes.keys()].filter((p) => parseSnapshotPath(p)), compactedShards, expired: plan.expire, removedAttempts, removedResults, commit: head, pushAttempts: attempt };
      }
      const err = push.stderr + push.stdout.toString('utf8');
      if (AUTH_ERRORS.test(err) && !RACE_ERRORS.test(err)) throw new ReadOnlyError(`cannot push to ${this.opts.branch}: ${scrub(err)}`);
      last = scrub(err);
    }
    throw new Error(`compaction could not push after ${max} attempts: ${last}`);
  }

  /**
   * Replace the branch with a single commit holding the current tree, so deleted data is gone from
   * branch history too. Uses --force-with-lease against the fetched tip.
   */
  async squashHistory(): Promise<string> {
    const tip = (await this.must(['rev-parse', 'HEAD'])).stdout.toString('utf8').trim();
    const tree = (await this.must(['rev-parse', 'HEAD^{tree}'])).stdout.toString('utf8').trim();
    const commit = (await this.must(['commit-tree', tree, '-m', 'flakeprint: squash history after deletion'])).stdout.toString('utf8').trim();
    const push = await this.run(['push', '--quiet', `--force-with-lease=refs/heads/${this.opts.branch}:${tip}`, 'origin', `${commit}:refs/heads/${this.opts.branch}`]);
    if (push.code !== 0) throw new Error(`squash push failed: ${scrub(push.stderr)}`);
    return commit;
  }

  private async hasHead(): Promise<boolean> {
    return (await this.run(['rev-parse', '--verify', '--quiet', 'HEAD'])).code === 0;
  }

  /**
   * Write non-shard files (badge, evidence capsules) in one commit. `immutable` files are skipped
   * when they already exist; others are replaced only when the content differs. Races retry.
   */
  async writeFiles(files: Array<{ path: string; content: Buffer; immutable: boolean }>, message: string, maxAttempts = 6): Promise<{ written: string[]; attempts: number }> {
    for (const f of files) if (!EXTRA_PATH.test(f.path)) throw new Error(`refusing to write unexpected path: ${f.path}`);
    const sleep = this.opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    let last = '';
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (attempt > 1) {
        await sleep(Math.round(400 * 2 ** (attempt - 2) * (0.5 + Math.random())));
        await this.fetch();
      }
      const todo: typeof files = [];
      for (const f of files) {
        if (await this.pathExists(f.path)) {
          if (f.immutable) continue;
          const cur = await this.run(['cat-file', 'blob', `HEAD:${f.path}`]);
          if (cur.code === 0 && Buffer.compare(cur.stdout, f.content) === 0) continue;
        }
        todo.push(f);
      }
      if (!todo.length) return { written: [], attempts: attempt };
      for (const f of todo) {
        const abs = join(this.opts.dir, f.path);
        await mkdir(dirname(abs), { recursive: true });
        await writeFile(abs, f.content);
        await this.must(['add', '--', f.path]);
      }
      await this.must(['commit', '--quiet', '--no-verify', '-m', message]);
      const push = await this.run(['push', '--quiet', '--porcelain', 'origin', `HEAD:refs/heads/${this.opts.branch}`]);
      if (push.code === 0) {
        this.branchExists = true;
        return { written: todo.map((f) => f.path), attempts: attempt };
      }
      const err = push.stderr + push.stdout.toString('utf8');
      if (AUTH_ERRORS.test(err) && !RACE_ERRORS.test(err)) throw new ReadOnlyError(`cannot push to ${this.opts.branch}: ${scrub(err)}`);
      last = scrub(err);
    }
    throw new Error(`could not push files after ${maxAttempts} attempts: ${last}`);
  }

  /**
   * Add one shard and push. Idempotent: if the path already exists on the branch (the same attempt
   * was already recorded), nothing is written. On a push race: back off, re-fetch, re-apply, retry.
   */
  async writeShard(path: string, content: Buffer, message: string, maxAttempts = 6, baseDelayMs = 400): Promise<WriteResult> {
    if (!parseShardPath(path)) throw new Error(`refusing to write non-shard path: ${path}`);
    const sleep = this.opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    let lastErr = '';
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (attempt > 1) {
        const delay = Math.round(baseDelayMs * 2 ** (attempt - 2) * (0.5 + Math.random()));
        this.log(`push race (attempt ${attempt - 1}/${maxAttempts}); retrying in ${delay} ms`);
        await sleep(delay);
        await this.fetch();
      }
      if (await this.pathExists(path)) return { status: 'exists', path, attempts: attempt };

      const abs = join(this.opts.dir, path);
      await mkdir(dirname(abs), { recursive: true });
      await writeFile(abs, content);
      await this.must(['add', '--', path]);
      await this.must(['commit', '--quiet', '--no-verify', '-m', message]);
      const push = await this.run(['push', '--quiet', '--porcelain', 'origin', `HEAD:refs/heads/${this.opts.branch}`]);
      if (push.code === 0) {
        const head = (await this.must(['rev-parse', 'HEAD'])).stdout.toString('utf8').trim();
        this.branchExists = true;
        return { status: 'written', path, attempts: attempt, commit: head };
      }
      const err = push.stderr + push.stdout.toString('utf8');
      if (AUTH_ERRORS.test(err) && !RACE_ERRORS.test(err)) throw new ReadOnlyError(`cannot push to ${this.opts.branch}: ${scrub(err)}`);
      lastErr = scrub(err);
      if (!RACE_ERRORS.test(err)) {
        // Unknown error (network blip, 5xx): still retry, the loop is bounded.
        this.log(`push failed: ${lastErr}`);
      }
    }
    throw new Error(`could not push ${path} after ${maxAttempts} attempts: ${lastErr}`);
  }
}

/** Strip anything that looks like a credential from git error output before it is logged. */
export function scrub(s: string): string {
  return s
    .replace(/AUTHORIZATION:\s*\S+\s+\S+/gi, 'AUTHORIZATION: ***')
    .replace(/(https?:\/\/)[^/\s@]+@/gi, '$1***@')
    .trim()
    .slice(0, 2000);
}
