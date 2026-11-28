/** Tiny GitHub REST client for the Action, with bounded backoff on rate limits and 5xx. */
export class ApiError extends Error {
  override name = 'ApiError';
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export interface ApiOptions {
  apiUrl: string;
  token: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
}

export class Api {
  constructor(private readonly o: ApiOptions) {}

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const f = this.o.fetchImpl ?? fetch;
    const sleep = this.o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const max = this.o.maxRetries ?? 3;
    for (let attempt = 0; ; attempt++) {
      const res = await f(`${this.o.apiUrl}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.o.token}`,
          accept: 'application/vnd.github+json',
          'x-github-api-version': '2022-11-28',
          'user-agent': 'flakeprint-action',
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(20_000),
      });
      if (res.ok) return (res.status === 204 ? undefined : await res.json()) as T;
      const delay = retryDelay(res, attempt);
      if (delay !== undefined && attempt < max) {
        await sleep(delay);
        continue;
      }
      const msg = ((await res.json().catch(() => ({}))) as { message?: string }).message ?? res.statusText;
      throw new ApiError(res.status, `GitHub API ${method} ${path} → ${res.status}: ${msg}`);
    }
  }
}

/** Milliseconds to wait before retrying, or undefined when the response should not be retried. */
export function retryDelay(res: Pick<Response, 'status' | 'headers'>, attempt: number): number | undefined {
  const h = res.headers;
  const cap = 60_000;
  if (res.status === 429 || (res.status === 403 && (h.get('retry-after') || h.get('x-ratelimit-remaining') === '0'))) {
    const ra = Number(h.get('retry-after'));
    if (Number.isFinite(ra) && ra > 0) return Math.min(cap, ra * 1000);
    const reset = Number(h.get('x-ratelimit-reset'));
    if (Number.isFinite(reset) && reset > 0) return Math.min(cap, Math.max(1000, reset * 1000 - Date.now()));
    return Math.min(cap, 1000 * 2 ** attempt);
  }
  if (res.status >= 500) return Math.min(cap, 500 * 2 ** attempt);
  return undefined;
}
