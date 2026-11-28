import { decodeShard, decodeSnapshot, parseShardPath, parseSnapshotPath } from '@flakeprint/core';
import type { AttemptShard } from '@flakeprint/core';

export interface GitHubOptions {
  token?: string;
  apiUrl: string;
  fetchImpl?: typeof fetch;
}

/** Server-to-GitHub calls: reading the data branch and dispatching stress workflows. */
export class GitHub {
  constructor(private readonly o: GitHubOptions) {}

  async req<T>(method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> {
    const f = this.o.fetchImpl ?? fetch;
    for (let attempt = 0; ; attempt++) {
      const res = await f(`${this.o.apiUrl}${path}`, {
        method,
        headers: { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'flakeprint-backend', ...(this.o.token ? { authorization: `Bearer ${this.o.token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(20_000),
      });
      const limited = res.status === 429 || (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0');
      if ((limited || res.status >= 500) && attempt < 2) {
        await new Promise((r) => setTimeout(r, Math.min(10_000, Number(res.headers.get('retry-after') ?? 0) * 1000 || 500 * 2 ** attempt)));
        continue;
      }
      const text = await res.text();
      return { status: res.status, body: (text ? JSON.parse(text) : undefined) as T };
    }
  }

  /** Read new shards (and snapshots) from the data branch; `known` skips paths already mirrored. */
  async readDataBranch(repo: string, branch: string, known: (path: string) => boolean, limit = 2000): Promise<{ shards: AttemptShard[]; skipped: number; missing: boolean; errors: string[] }> {
    const tree = await this.req<{ tree: Array<{ path: string; type: string; sha: string }>; truncated: boolean }>('GET', `/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
    if (tree.status === 404 || tree.status === 409) return { shards: [], skipped: 0, missing: true, errors: [] };
    if (tree.status !== 200) throw new Error(`GitHub ${tree.status} reading ${repo}@${branch}`);
    const errors: string[] = tree.body.truncated ? ['tree truncated: run the compaction workflow'] : [];
    const entries = tree.body.tree.filter((e) => e.type === 'blob' && (parseShardPath(e.path) || parseSnapshotPath(e.path)));
    const todo = entries.filter((e) => !parseShardPath(e.path) || !known(e.path)).slice(-limit);
    const shards: AttemptShard[] = [];
    const queue = [...todo];
    await Promise.all(
      Array.from({ length: 6 }, async () => {
        for (let e = queue.shift(); e; e = queue.shift()) {
          const b = await this.req<{ content: string; encoding: string }>('GET', `/repos/${repo}/git/blobs/${e.sha}`);
          if (b.status !== 200) {
            errors.push(`${e.path}: GitHub ${b.status}`);
            continue;
          }
          try {
            const buf = Buffer.from(b.body.content, 'base64');
            if (parseShardPath(e.path)) shards.push(decodeShard(buf));
            else shards.push(...decodeSnapshot(buf));
          } catch (err) {
            errors.push(`${e.path}: ${(err as Error).message}`);
          }
        }
      }),
    );
    return { shards, skipped: entries.length - todo.length, missing: false, errors };
  }

  /** Start the reusable stress workflow (workflow_dispatch) and find the run it created. */
  async dispatchStress(repo: string, o: { workflow: string; ref: string; inputs: Record<string, string> }): Promise<{ dispatched: boolean; runUrl?: string; runId?: number; status: number; message?: string }> {
    const since = Date.now() - 5_000;
    const d = await this.req<{ message?: string }>('POST', `/repos/${repo}/actions/workflows/${encodeURIComponent(o.workflow)}/dispatches`, { ref: o.ref, inputs: o.inputs });
    if (d.status !== 204) return { dispatched: false, status: d.status, ...(d.body?.message ? { message: d.body.message } : {}) };
    for (let i = 0; i < 5; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      const runs = await this.req<{ workflow_runs: Array<{ id: number; html_url: string; created_at: string; event: string }> }>('GET', `/repos/${repo}/actions/workflows/${encodeURIComponent(o.workflow)}/runs?event=workflow_dispatch&per_page=5`);
      const run = runs.body?.workflow_runs?.find((r) => Date.parse(r.created_at) >= since);
      if (run) return { dispatched: true, runId: run.id, runUrl: run.html_url, status: 204 };
    }
    return { dispatched: true, status: 204, message: 'dispatched; run not visible yet' };
  }

  async run(repo: string, runId: number) {
    return this.req<{ status: string; conclusion: string | null; html_url: string; run_attempt: number }>('GET', `/repos/${repo}/actions/runs/${runId}`);
  }
}
