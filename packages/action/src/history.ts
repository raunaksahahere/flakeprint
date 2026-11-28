import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { decodeShard, parseShardPath } from '@flakeprint/core';
import type { AttemptShard } from '@flakeprint/core';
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
    const r = await this.run(['fetch', '--quiet', '--no-tags', '--depth=1', 'origin', `+refs/heads/${this.opts.branch}:${ref}`]);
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
    await this.must(['checkout', '--quiet', '--force', '-B', 'flakeprint-work', ref]);
    return true;
  }

  /** All shard paths on the data branch tip. */
  async listShards(): Promise<string[]> {
    if (!this.branchExists) return [];
    const r = await this.must(['ls-tree', '-r', '--name-only', 'HEAD', '--', 'runs']);
    return r.stdout
      .toString('utf8')
      .split('\n')
      .filter((p) => parseShardPath(p) !== undefined);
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
    const r = await this.run(['cat-file', '-e', `HEAD:${path}`]);
    return r.code === 0;
  }

  private async hasHead(): Promise<boolean> {
    return (await this.run(['rev-parse', '--verify', '--quiet', 'HEAD'])).code === 0;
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
