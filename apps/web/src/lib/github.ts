import { createHash } from 'node:crypto';

export class GitHubError extends Error {
  override name = 'GitHubError';
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

interface CacheEntry {
  etag: string;
  body: unknown;
  at: number;
}

/** Process-wide ETag cache. Keys include a hash of the token, so users never share entries. */
const etagCache = new Map<string, CacheEntry>();
/** Git blobs are content-addressed and immutable: cache by (repo, blob sha). */
const blobCache = new Map<string, Buffer>();
const MAX_ENTRIES = 2000;

function remember<K, V>(m: Map<K, V>, k: K, v: V) {
  if (m.size >= MAX_ENTRIES) m.delete(m.keys().next().value as K);
  m.set(k, v);
}

export interface Repo {
  id: number;
  full_name: string;
  name: string;
  owner: { login: string };
  private: boolean;
  html_url: string;
  default_branch: string;
  pushed_at?: string | null;
  updated_at?: string | null;
}

export interface Installation {
  id: number;
  account: { login: string; type?: string } | null;
  repository_selection?: string;
}

export interface WorkflowRun {
  id: number;
  name: string | null;
  display_title?: string;
  run_number: number;
  run_attempt: number;
  status: string | null;
  conclusion: string | null;
  head_sha: string;
  head_branch: string | null;
  event: string;
  html_url: string;
  created_at: string;
  updated_at: string;
  path?: string;
}

export interface Step {
  name: string;
  status: string;
  conclusion: string | null;
  number: number;
  started_at?: string | null;
  completed_at?: string | null;
}

export interface Job {
  id: number;
  run_id: number;
  run_attempt?: number;
  name: string;
  status: string;
  conclusion: string | null;
  started_at: string | null;
  completed_at: string | null;
  html_url: string | null;
  runner_name?: string | null;
  steps?: Step[];
}

export interface GitHubUser {
  login: string;
  id: number;
  avatar_url: string;
  name?: string | null;
}

const enc = encodeURIComponent;

/** Process-wide health signals for /api/health. */
export const health = {
  requests: 0,
  errors: 0,
  retries: 0,
  lastError: undefined as undefined | { at: string; status: number; message: string },
  rateLimit: undefined as undefined | { remaining: number; limit: number; reset: string },
};

/** Wait before retrying a GitHub response, or undefined to give up. Honors retry-after / rate-limit reset. */
export function retryDelay(res: Pick<Response, 'status' | 'headers'>, attempt: number, cap = 10_000): number | undefined {
  const h = res.headers;
  if (res.status === 429 || (res.status === 403 && (h.get('retry-after') || h.get('x-ratelimit-remaining') === '0'))) {
    const ra = Number(h.get('retry-after'));
    if (Number.isFinite(ra) && ra > 0) return ra * 1000 <= cap ? ra * 1000 : undefined;
    const reset = Number(h.get('x-ratelimit-reset'));
    if (Number.isFinite(reset) && reset > 0) {
      const wait = Math.max(1000, reset * 1000 - Date.now());
      return wait <= cap ? wait : undefined; // a page can't wait an hour: fail fast with a clear error
    }
    return Math.min(cap, 1000 * 2 ** attempt);
  }
  if (res.status >= 500) return Math.min(cap, 300 * 2 ** attempt);
  return undefined;
}

/** Minimal REST client for the user-to-server token. Conditional requests save rate limit. */
export class GitHubClient {
  private readonly tokenKey: string;

  constructor(
    private readonly token: string,
    private readonly apiUrl: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.tokenKey = createHash('sha256').update(token).digest('hex').slice(0, 16);
  }

  async request<T>(path: string, opts: { cache?: boolean; method?: 'POST' | 'PUT' | 'PATCH' | 'DELETE'; body?: unknown } = {}): Promise<T> {
    const url = path.startsWith('http') ? path : `${this.apiUrl}${path}`;
    const key = `${this.tokenKey} ${url}`;
    // Writes are never cached and never retried (a retried POST could open a second PR).
    const write = opts.method !== undefined;
    const cached = opts.cache === false || write ? undefined : etagCache.get(key);
    const headers: Record<string, string> = {
      authorization: `Bearer ${this.token}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'flakeprint-web',
    };
    if (cached) headers['if-none-match'] = cached.etag;
    if (write) headers['content-type'] = 'application/json';
    let res: Response;
    for (let attempt = 0; ; attempt++) {
      health.requests++;
      res = await this.fetchImpl(url, { method: opts.method ?? 'GET', headers, ...(write ? { body: JSON.stringify(opts.body ?? {}) } : {}), cache: 'no-store', signal: AbortSignal.timeout(20_000) });
      const rem = res.headers.get('x-ratelimit-remaining');
      if (rem !== null) health.rateLimit = { remaining: Number(rem), limit: Number(res.headers.get('x-ratelimit-limit') ?? 0), reset: new Date(Number(res.headers.get('x-ratelimit-reset') ?? 0) * 1000).toISOString() };
      const delay = res.ok || res.status === 304 || write ? undefined : retryDelay(res, attempt);
      if (delay === undefined || attempt >= 2) break;
      health.retries++;
      await new Promise((r) => setTimeout(r, delay));
    }
    if (res.status === 304 && cached) return cached.body as T;
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      const limited = res.status === 429 || (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0');
      const message = limited ? `GitHub rate limit reached for ${path}; try again after ${health.rateLimit?.reset ?? 'the reset time'}` : `GitHub API ${res.status} for ${path}: ${body.message ?? res.statusText}`;
      health.errors++;
      health.lastError = { at: new Date().toISOString(), status: res.status, message };
      throw new GitHubError(res.status, message);
    }
    if (res.status === 204) return undefined as T;
    const body = (await res.json()) as T;
    const etag = res.headers.get('etag');
    if (etag && opts.cache !== false && !write) remember(etagCache, key, { etag, body, at: Date.now() });
    return body;
  }

  /** Follow `per_page`/`page` pagination for list endpoints that wrap items in a key. */
  private async paginate<T>(path: string, key: string, maxPages = 10): Promise<T[]> {
    const out: T[] = [];
    for (let page = 1; page <= maxPages; page++) {
      const sep = path.includes('?') ? '&' : '?';
      const body = await this.request<Record<string, unknown>>(`${path}${sep}per_page=100&page=${page}`);
      const items = (body[key] as T[]) ?? [];
      out.push(...items);
      const total = typeof body.total_count === 'number' ? body.total_count : undefined;
      if (items.length < 100 || (total !== undefined && out.length >= total)) break;
    }
    return out;
  }

  send<T>(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body: unknown): Promise<T> {
    return this.request<T>(path, { method, body });
  }

  getUser() {
    return this.request<GitHubUser>('/user');
  }

  /** Installations of *this* GitHub App that the signed-in user can access. */
  listInstallations() {
    return this.paginate<Installation>('/user/installations', 'installations');
  }

  /** Repositories in one installation that the user can also access (GitHub computes the intersection). */
  listInstallationRepos(installationId: number) {
    return this.paginate<Repo>(`/user/installations/${installationId}/repositories`, 'repositories');
  }

  listRuns(owner: string, repo: string, perPage = 20) {
    return this.request<{ workflow_runs: WorkflowRun[] }>(`/repos/${enc(owner)}/${enc(repo)}/actions/runs?per_page=${perPage}`).then((b) => b.workflow_runs);
  }

  getRun(owner: string, repo: string, runId: string) {
    return this.request<WorkflowRun>(`/repos/${enc(owner)}/${enc(repo)}/actions/runs/${enc(runId)}`);
  }

  getRunAttempt(owner: string, repo: string, runId: string, attempt: number) {
    return this.request<WorkflowRun>(`/repos/${enc(owner)}/${enc(repo)}/actions/runs/${enc(runId)}/attempts/${attempt}`);
  }

  listJobsForAttempt(owner: string, repo: string, runId: string, attempt: number) {
    return this.paginate<Job>(`/repos/${enc(owner)}/${enc(repo)}/actions/runs/${enc(runId)}/attempts/${attempt}/jobs`, 'jobs', 5);
  }

  /** Full tree of the data branch, or undefined if the branch does not exist. */
  async getTree(owner: string, repo: string, branch: string): Promise<{ tree: Array<{ path: string; type: string; sha: string }>; truncated: boolean } | undefined> {
    try {
      return await this.request(`/repos/${enc(owner)}/${enc(repo)}/git/trees/${enc(branch)}?recursive=1`);
    } catch (e) {
      if (e instanceof GitHubError && (e.status === 404 || e.status === 409)) return undefined;
      throw e;
    }
  }

  /** One tree level (non-recursive) by tree SHA or `branch:path`. */
  async getTreeLevel(owner: string, repo: string, treeish: string): Promise<Array<{ path: string; type: string; sha: string }>> {
    const body = await this.request<{ tree: Array<{ path: string; type: string; sha: string }> }>(`/repos/${enc(owner)}/${enc(repo)}/git/trees/${enc(treeish)}`);
    return body.tree;
  }

  /** Recursive tree under one subtree SHA. */
  getSubtree(owner: string, repo: string, sha: string) {
    return this.request<{ tree: Array<{ path: string; type: string; sha: string }>; truncated: boolean }>(`/repos/${enc(owner)}/${enc(repo)}/git/trees/${enc(sha)}?recursive=1`);
  }

  /** A text file from the default branch (or `ref`), or undefined when it does not exist. */
  async getTextFile(owner: string, repo: string, path: string, ref?: string): Promise<string | undefined> {
    try {
      const body = await this.request<{ content?: string; encoding?: string; type?: string }>(`/repos/${enc(owner)}/${enc(repo)}/contents/${path.split('/').map(enc).join('/')}${ref ? `?ref=${enc(ref)}` : ''}`);
      if (body.type !== 'file' || body.encoding !== 'base64' || !body.content) return undefined;
      return Buffer.from(body.content, 'base64').toString('utf8');
    } catch (e) {
      if (e instanceof GitHubError && (e.status === 404 || e.status === 403)) return undefined;
      throw e;
    }
  }

  /** Directory listing (contents API), or [] when missing. */
  async listDir(owner: string, repo: string, path: string): Promise<Array<{ name: string; path: string; type: string }>> {
    try {
      const body = await this.request<Array<{ name: string; path: string; type: string }>>(`/repos/${enc(owner)}/${enc(repo)}/contents/${path.split('/').map(enc).join('/')}`);
      return Array.isArray(body) ? body : [];
    } catch (e) {
      if (e instanceof GitHubError && (e.status === 404 || e.status === 403)) return [];
      throw e;
    }
  }

  async getBlob(owner: string, repo: string, sha: string): Promise<Buffer> {
    const k = `${owner}/${repo}/${sha}`.toLowerCase();
    const hit = blobCache.get(k);
    if (hit) return hit;
    const body = await this.request<{ content: string; encoding: string }>(`/repos/${enc(owner)}/${enc(repo)}/git/blobs/${enc(sha)}`, { cache: false });
    if (body.encoding !== 'base64') throw new Error(`unexpected blob encoding ${body.encoding}`);
    const buf = Buffer.from(body.content, 'base64');
    remember(blobCache, k, buf);
    return buf;
  }
}

export function clearGitHubCaches() {
  etagCache.clear();
  blobCache.clear();
}
