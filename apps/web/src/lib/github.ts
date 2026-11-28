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

  async request<T>(path: string, opts: { cache?: boolean } = {}): Promise<T> {
    const url = path.startsWith('http') ? path : `${this.apiUrl}${path}`;
    const key = `${this.tokenKey} ${url}`;
    const cached = opts.cache === false ? undefined : etagCache.get(key);
    const headers: Record<string, string> = {
      authorization: `Bearer ${this.token}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'flakeprint-web',
    };
    if (cached) headers['if-none-match'] = cached.etag;
    const res = await this.fetchImpl(url, { headers, cache: 'no-store', signal: AbortSignal.timeout(20_000) });
    if (res.status === 304 && cached) return cached.body as T;
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      throw new GitHubError(res.status, `GitHub API ${res.status} for ${path}: ${body.message ?? res.statusText}`);
    }
    const body = (await res.json()) as T;
    const etag = res.headers.get('etag');
    if (etag && opts.cache !== false) remember(etagCache, key, { etag, body, at: Date.now() });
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
