import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http';
import { GoogleGenAI } from '@google/genai';
import {
  DETECTOR_VERSION,
  analyze,
  applyRenames,
  buildResults,
  buildTestStats,
  compareBy,
  countResults,
  decodeShard,
  detectRenames,
  flakeDebt,
  jobKey,
  parseReport,
  periodSeries,
  predictFlakeRisk,
  recommend,
  repoOverview,
  settingsKey,
  sha256Hex,
  statsRow,
  testHealth,
} from '@flakeprint/core';
import type { AttemptShard, TestSettings } from '@flakeprint/core';
import { AI_MODEL, evidenceFacts, evidenceKey, explain, proposeFix } from './ai.ts';
import type { Explanation, LocalLlm } from './ai.ts';
import { SESSION_COOKIE, SESSION_HOURS, STATE_COOKIE, checkCsrf, cookie, csrfToken, isAdmin, parseCookies, randomToken, readSession, signSession, verifyGithubSignature } from './auth.ts';
import type { Session } from './auth.ts';
import { Store } from './db.ts';
import { GitHub } from './github.ts';
import { adminPage, statusPage } from './page.ts';
import { DEFAULT_LIMITS, RateLimiter } from './ratelimit.ts';
import type { Bucket, Limits } from './ratelimit.ts';
import { createJira, createLinear } from './tickets.ts';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createServer as createMcpServer, registerRemoteTools } from '@flakeprint/mcp';
import type { ApiCall } from '@flakeprint/mcp';

/** CORS for /mcp only: browser-based MCP clients connect cross-origin. No cookies are read there. */
const MCP_CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, GET, DELETE, OPTIONS',
  'access-control-allow-headers': 'content-type, accept, authorization, mcp-protocol-version, mcp-session-id, last-event-id',
  'access-control-expose-headers': 'mcp-session-id, mcp-protocol-version',
  'access-control-max-age': '86400',
};

export interface AppConfig {
  dbPath: string;
  webhookSecret?: string;
  /** GitHub OAuth App for admin sign-in. */
  oauthClientId?: string;
  oauthClientSecret?: string;
  /** GitHub logins (or user IDs) allowed into /admin. */
  admins: string[];
  /** Signs the session cookie. Without it a random one is used, so sign-ins end on restart. */
  sessionSecret: string;
  /** Public base URL (for the OAuth callback). Defaults to RENDER_EXTERNAL_URL, then the request host. */
  publicUrl?: string;
  githubWebUrl: string;
  limits?: Partial<Limits>;
  githubToken?: string;
  githubApiUrl: string;
  dataBranch: string;
  gemini?: GoogleGenAI;
  aiModel?: string;
  /** Self-hosted model tried before Gemini (LOCAL_LLM_URL). */
  local?: LocalLlm;
  stressWorkflow: string;
  stressRepo?: string;
  retentionDays: number;
  publicStatus: boolean;
  env: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  log?: (m: string) => void;
}

export function configFromEnv(env: Record<string, string | undefined> = process.env): AppConfig {
  return {
    dbPath: env.FLAKEPRINT_DB ?? '/data/flakeprint.db',
    ...(env.GITHUB_OAUTH_CLIENT_ID ? { oauthClientId: env.GITHUB_OAUTH_CLIENT_ID } : {}),
    ...(env.GITHUB_OAUTH_CLIENT_SECRET ? { oauthClientSecret: env.GITHUB_OAUTH_CLIENT_SECRET } : {}),
    admins: (env.FLAKEPRINT_ADMINS ?? '').split(',').map((x) => x.trim()).filter(Boolean),
    sessionSecret: env.FLAKEPRINT_SESSION_SECRET || randomToken(),
    ...(env.FLAKEPRINT_PUBLIC_URL || env.RENDER_EXTERNAL_URL ? { publicUrl: (env.FLAKEPRINT_PUBLIC_URL || env.RENDER_EXTERNAL_URL)!.replace(/\/+$/, '') } : {}),
    githubWebUrl: (env.GITHUB_WEB_URL ?? 'https://github.com').replace(/\/$/, ''),
    ...(env.GITHUB_WEBHOOK_SECRET ? { webhookSecret: env.GITHUB_WEBHOOK_SECRET } : {}),
    ...(env.GITHUB_TOKEN ? { githubToken: env.GITHUB_TOKEN } : {}),
    githubApiUrl: (env.GITHUB_API_URL ?? 'https://api.github.com').replace(/\/$/, ''),
    dataBranch: env.FLAKEPRINT_DATA_BRANCH ?? 'flakeprint-data',
    // Without a Gemini API key (Google AI Studio), AI explanations are off.
    ...(env.GEMINI_API_KEY ? { gemini: new GoogleGenAI({ apiKey: env.GEMINI_API_KEY }) } : {}),
    ...(env.FLAKEPRINT_AI_MODEL ? { aiModel: env.FLAKEPRINT_AI_MODEL } : {}),
    ...(env.LOCAL_LLM_URL ? { local: { url: env.LOCAL_LLM_URL, model: env.LOCAL_LLM_MODEL || 'minicpm5-1b', ...(env.LOCAL_LLM_KEY ? { key: env.LOCAL_LLM_KEY } : {}) } } : {}),
    stressWorkflow: env.FLAKEPRINT_STRESS_WORKFLOW ?? 'stress.yml',
    ...(env.FLAKEPRINT_STRESS_REPO ? { stressRepo: env.FLAKEPRINT_STRESS_REPO } : {}),
    retentionDays: Number(env.FLAKEPRINT_RETENTION_DAYS ?? 180),
    publicStatus: env.FLAKEPRINT_PUBLIC_STATUS !== 'false',
    env,
  };
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly headers: Record<string, string> = {},
  ) {
    super(message);
  }
}

const REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const MAX_BODY = 20 * 1024 * 1024;

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const c of req) {
    n += (c as Buffer).length;
    if (n > MAX_BODY) throw new HttpError(413, 'body too large');
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks);
}

function json(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers });
  res.end(JSON.stringify(body));
}

const HTML_HEADERS = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'", 'x-frame-options': 'DENY', 'referrer-policy': 'same-origin' };

/** Request body + headers for the shared REST API (an HTTP request, or an MCP tool call in-process). */
interface ApiInput {
  raw: () => Promise<Buffer>;
  headers: IncomingHttpHeaders;
}
export interface ApiResult {
  status: number;
  body: unknown;
  headers?: Record<string, string>;
}

/** Who is calling: a signed-in admin, a signed-in non-admin, or the public. */
interface Caller {
  session?: Session;
  admin: boolean;
  actor: string;
  ip: string;
}

export function createApp(cfg: AppConfig) {
  const store = new Store(cfg.dbPath);
  const limiter = new RateLimiter({ ...DEFAULT_LIMITS, ...cfg.limits });
  const oauthOn = !!(cfg.oauthClientId && cfg.oauthClientSecret);
  const fetchImpl = cfg.fetchImpl ?? fetch;
  const gh = new GitHub({ apiUrl: cfg.githubApiUrl, ...(cfg.githubToken ? { token: cfg.githubToken } : {}), ...(cfg.fetchImpl ? { fetchImpl: cfg.fetchImpl } : {}) });
  const log = cfg.log ?? ((m: string) => console.log(m));
  const startedAt = new Date().toISOString();

  function history(repo: string) {
    const raw = store.shards(repo);
    const shards = applyRenames(raw, detectRenames(raw));
    const stats = buildTestStats(shards);
    const health = new Map(stats.map((s) => [s.idHash, testHealth(s)]));
    return { shards, stats, health };
  }

  // ---- job worker: syncs, stress dispatches, retention ----
  let busy = false;
  async function work(): Promise<number> {
    if (busy) return 0;
    busy = true;
    let n = 0;
    try {
      for (let job = store.nextJob(); job; job = store.nextJob()) {
        n++;
        try {
          if (job.kind === 'sync') {
            const r = await gh.readDataBranch(job.repo!, cfg.dataBranch, (p) => store.hasShard(job.repo!, p));
            let added = 0;
            for (const s of r.shards) if (store.putShard(job.repo!, s)) added++;
            store.finishJob(job.id, 'done', { added, alreadyMirrored: r.skipped, branchMissing: r.missing, errors: r.errors.slice(0, 20) });
          } else if (job.kind === 'stress') {
            const p = job.payload as { repo: string; ref: string; inputs: Record<string, string> };
            const r = await gh.dispatchStress(p.repo, { workflow: cfg.stressWorkflow, ref: p.ref, inputs: p.inputs });
            store.finishJob(job.id, r.dispatched ? 'done' : 'failed', r, r.dispatched ? undefined : `GitHub ${r.status}: ${r.message ?? 'dispatch failed'}`);
          } else if (job.kind === 'prune') {
            store.finishJob(job.id, 'done', store.prune(cfg.retentionDays));
          } else store.finishJob(job.id, 'failed', undefined, `unknown job kind ${job.kind}`);
        } catch (e) {
          const retry = job.attempts < 3;
          store.finishJob(job.id, retry ? 'queued' : 'failed', undefined, (e as Error).message);
          log(`job ${job.id} (${job.kind}) ${retry ? 'will retry' : 'failed'}: ${(e as Error).message}`);
          if (retry) break; // let the next tick retry after a pause
        }
      }
    } finally {
      busy = false;
    }
    return n;
  }

  function caller(req: IncomingMessage): Caller {
    const session = readSession(cfg.sessionSecret, parseCookies(req.headers.cookie)[SESSION_COOKIE]);
    const admin = isAdmin(cfg.admins, session);
    const ip = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0]!.trim() || 'unknown';
    return { ...(session ? { session } : {}), admin, actor: session?.login ?? 'public', ip };
  }

  /** Admin-only: a GitHub sign-in listed in FLAKEPRINT_ADMINS. Writes also need the CSRF token. */
  function needAdmin(c: Caller, csrf?: unknown): Session {
    if (!c.session) throw new HttpError(401, 'sign in with GitHub at /admin');
    if (!c.admin) throw new HttpError(403, `${c.session.login} is not an admin of this backend`);
    if (csrf !== undefined && !checkCsrf(cfg.sessionSecret, c.session, csrf)) throw new HttpError(403, 'missing or invalid CSRF token');
    return c.session;
  }

  /** Hourly limits for the public; admins are not limited. */
  function limit(c: Caller, bucket: Bucket) {
    if (c.admin) return;
    const r = limiter.take(bucket, c.ip);
    if (!r.ok) throw new HttpError(429, `${bucket} limit reached for ${r.scope === 'you' ? 'your address' : 'this backend'}; retry in ${Math.ceil(r.retryAfter / 60)} min`, { 'retry-after': String(r.retryAfter) });
  }

  function audit(c: Caller, action: string, target?: string, detail?: unknown) {
    store.audit({ actor: c.actor, role: c.admin ? 'admin' : c.session ? 'user' : 'public', action, ...(target ? { target } : {}), ...(detail !== undefined ? { detail } : {}), ip: c.ip });
  }

  function baseUrl(req: IncomingMessage): string {
    if (cfg.publicUrl) return cfg.publicUrl;
    const proto = String(req.headers['x-forwarded-proto'] ?? 'http').split(',')[0]!.trim();
    return `${proto}://${req.headers.host ?? 'localhost'}`;
  }

  async function form(req: IncomingMessage): Promise<URLSearchParams> {
    return new URLSearchParams((await readBody(req)).toString('utf8'));
  }

  function redirect(res: ServerResponse, to: string, cookies: string[] = []) {
    res.writeHead(303, { location: to, 'cache-control': 'no-store', ...(cookies.length ? { 'set-cookie': cookies } : {}) });
    res.end();
  }

  /** In-flight Gemini calls per evidence, so a repeated request waits for the same answer. */
  const inflight = new Map<string, Promise<Explanation>>();

  /**
   * Explanation with caching; the Gemini call itself counts against the `ai` limit. With `waitMs`,
   * a slow model answer does not hold the request: the facts come back with `aiStatus: "pending"`
   * while generation continues and is cached for the next request.
   */
  async function explainFacts(c: Caller, repo: string, idHash: string, facts: ReturnType<typeof evidenceFacts>, source: string, waitMs?: number) {
    const key = evidenceKey(facts);
    const cached = store.cachedExplanation(repo, idHash, key);
    if (cached) return { ...(cached as object), cached: true };
    const k = `${repo.toLowerCase()}#${idHash}#${key}`;
    let p = inflight.get(k);
    if (!p) {
      if (cfg.gemini || cfg.local) limit(c, 'ai');
      p = explain(cfg.gemini, facts, cfg.aiModel, cfg.local)
        .then((e) => {
          if (e.ai) store.saveExplanation(repo, idHash, key, e);
          audit(c, 'explain', `${repo}#${facts.test.id}`, { ai: e.aiStatus, refused: !!e.refused, source });
          return e;
        })
        .finally(() => inflight.delete(k));
      inflight.set(k, p);
      p.catch((e: unknown) => log(`explain ${k} failed: ${(e as Error).message}`));
    }
    if (!waitMs) return p;
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<undefined>((r) => (timer = setTimeout(() => r(undefined), waitMs)));
    const e = await Promise.race([p, late]).finally(() => clearTimeout(timer));
    return e ?? ({ model: cfg.aiModel ?? AI_MODEL, generatedAt: new Date().toISOString(), facts, ai: null, aiStatus: 'pending', disclaimer: 'AI hypotheses are still being generated. The observed facts above are complete; ask again in about a minute for the hypotheses (they are cached once ready).' } satisfies Explanation);
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://local');
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const method = req.method ?? 'GET';
    const c = caller(req);

    if (method === 'GET' && path === '/healthz') return json(res, 200, { status: 'ok', detector: DETECTOR_VERSION, startedAt, ...store.stats(), ai: cfg.gemini || cfg.local ? 'up' : 'down', github: !!cfg.githubToken, webhooks: !!cfg.webhookSecret, adminLogin: oauthOn, public: true, mcp: '/mcp' });

    if (method === 'GET' && path === '/') {
      if (!cfg.publicStatus) return json(res, 200, { service: 'flakeprint-backend', detector: DETECTOR_VERSION });
      res.writeHead(200, HTML_HEADERS);
      return void res.end(statusPage({ startedAt, stats: store.stats(), repos: store.repos(), jobs: store.recentJobs(15), analyses: store.recentAnalyses(10), ai: !!(cfg.gemini || cfg.local), github: !!cfg.githubToken, webhooks: !!cfg.webhookSecret, detector: DETECTOR_VERSION }));
    }

    // ---- admin: "Sign in with GitHub" (OAuth App), then FLAKEPRINT_ADMINS decides ----
    if (method === 'GET' && path === '/auth/github') {
      if (!oauthOn) throw new HttpError(503, 'GitHub sign-in is not configured (GITHUB_OAUTH_CLIENT_ID, GITHUB_OAUTH_CLIENT_SECRET)');
      const state = randomToken();
      const q = new URLSearchParams({ client_id: cfg.oauthClientId!, redirect_uri: `${baseUrl(req)}/auth/github/callback`, state, allow_signup: 'false' });
      res.writeHead(302, { location: `${cfg.githubWebUrl}/login/oauth/authorize?${q}`, 'cache-control': 'no-store', 'set-cookie': cookie(STATE_COOKIE, state, { maxAge: 600, secure: baseUrl(req).startsWith('https:'), path: '/auth' }) });
      return void res.end();
    }
    if (method === 'GET' && path === '/auth/github/callback') {
      if (!oauthOn) throw new HttpError(503, 'GitHub sign-in is not configured');
      const state = url.searchParams.get('state');
      const code = url.searchParams.get('code');
      const expected = parseCookies(req.headers.cookie)[STATE_COOKIE];
      if (!code || !state || !expected || state !== expected) throw new HttpError(400, 'sign-in expired or was not started here; open /admin and try again');
      const secure = baseUrl(req).startsWith('https:');
      const tok = await fetchImpl(`${cfg.githubWebUrl}/login/oauth/access_token`, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify({ client_id: cfg.oauthClientId, client_secret: cfg.oauthClientSecret, code, redirect_uri: `${baseUrl(req)}/auth/github/callback` }) });
      const t = (await tok.json().catch(() => ({}))) as { access_token?: string; error_description?: string };
      if (!t.access_token) throw new HttpError(401, `GitHub sign-in failed: ${t.error_description ?? tok.status}`);
      // The token is used once to read who signed in, then dropped: nothing about GitHub is stored.
      const u = await fetchImpl(`${cfg.githubApiUrl}/user`, { headers: { authorization: `Bearer ${t.access_token}`, accept: 'application/vnd.github+json', 'user-agent': 'flakeprint-backend' } });
      const user = (await u.json().catch(() => ({}))) as { login?: string; id?: number };
      if (!u.ok || !user.login || typeof user.id !== 'number') throw new HttpError(502, 'could not read the GitHub user');
      const session: Session = { login: user.login, id: user.id, exp: Date.now() + SESSION_HOURS * 3600_000 };
      const who: Caller = { session, admin: isAdmin(cfg.admins, session), actor: user.login, ip: c.ip };
      audit(who, 'sign-in', user.login);
      return redirect(res, '/admin', [cookie(SESSION_COOKIE, signSession(cfg.sessionSecret, session), { maxAge: SESSION_HOURS * 3600, secure }), cookie(STATE_COOKIE, '', { maxAge: 0, secure, path: '/auth' })]);
    }
    if (method === 'POST' && path === '/auth/logout') {
      const f = await form(req);
      if (c.session && !checkCsrf(cfg.sessionSecret, c.session, f.get('csrf'))) throw new HttpError(403, 'missing or invalid CSRF token');
      return redirect(res, '/admin', [cookie(SESSION_COOKIE, '', { maxAge: 0, secure: baseUrl(req).startsWith('https:') })]);
    }
    if (method === 'GET' && path === '/admin') {
      res.writeHead(200, HTML_HEADERS);
      const notice = url.searchParams.get('pruned') ? `Prune queued as job ${url.searchParams.get('pruned')}.` : undefined;
      return void res.end(adminPage({ configured: oauthOn && cfg.admins.length > 0, ...(c.session ? { login: c.session.login, csrf: csrfToken(cfg.sessionSecret, c.session) } : {}), admin: c.admin, ...(notice ? { notice } : {}), retentionDays: cfg.retentionDays, audit: c.admin ? store.auditLog(200) : [] }));
    }
    if (method === 'POST' && path === '/admin/prune') {
      needAdmin(c, (await form(req)).get('csrf') ?? '');
      const job = store.enqueue('prune', undefined, { days: cfg.retentionDays });
      audit(c, 'prune', undefined, { days: cfg.retentionDays });
      void work();
      return redirect(res, `/admin?pruned=${job}`);
    }

    // GitHub webhook: HMAC-verified, idempotent per delivery ID.
    if (method === 'POST' && path === '/webhooks/github') {
      if (!cfg.webhookSecret) throw new HttpError(503, 'webhooks are not configured (GITHUB_WEBHOOK_SECRET)');
      const body = await readBody(req);
      if (!verifyGithubSignature(cfg.webhookSecret, body, req.headers['x-hub-signature-256'] as string | undefined)) throw new HttpError(401, 'bad signature');
      const id = String(req.headers['x-github-delivery'] ?? '');
      const event = String(req.headers['x-github-event'] ?? '');
      if (!/^[0-9a-f-]{8,64}$/i.test(id)) throw new HttpError(400, 'missing delivery id');
      const payload = JSON.parse(body.toString('utf8')) as { action?: string; repository?: { full_name?: string }; workflow_run?: { status?: string } };
      const repo = payload.repository?.full_name;
      if (!store.firstDelivery(id, event, repo)) return json(res, 200, { duplicate: true });
      // A finished workflow run (or a push to the data branch) means new history to mirror.
      const relevant = (event === 'workflow_run' && payload.action === 'completed') || (event === 'push' && (payload as { ref?: string }).ref === `refs/heads/${cfg.dataBranch}`);
      if (relevant && repo && REPO.test(repo)) {
        const job = store.enqueue('sync', repo, { reason: `${event}:${payload.action ?? ''}`, delivery: id });
        void work();
        return json(res, 202, { queued: job });
      }
      return json(res, 200, { ignored: event });
    }

    // MCP (Streamable HTTP, stateless): any AI client can call Flakeprint's tools. Public like the
    // REST API; the session cookie is ignored here, so MCP calls are never admin calls.
    if (path === '/mcp') {
      if (method === 'OPTIONS') {
        res.writeHead(204, MCP_CORS);
        return void res.end();
      }
      if (method !== 'POST') return json(res, 405, { jsonrpc: '2.0', error: { code: -32000, message: 'This MCP server is stateless: send JSON-RPC with POST' }, id: null }, { ...MCP_CORS, allow: 'POST, OPTIONS' });
      const raw = (await readBody(req)).toString('utf8');
      let message: unknown;
      try {
        message = JSON.parse(raw);
      } catch {
        return json(res, 400, { jsonrpc: '2.0', error: { code: -32700, message: 'Parse error' }, id: null }, MCP_CORS);
      }
      const mc: Caller = { admin: false, actor: 'mcp', ip: c.ip };
      const server = createMcpServer();
      registerRemoteTools(server, { api: mcpApi(mc) });
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on('close', () => {
        void transport.close();
        void server.close();
      });
      for (const [k, v] of Object.entries(MCP_CORS)) res.setHeader(k, v);
      await server.connect(transport);
      await transport.handleRequest(req, res, message);
      return;
    }

    if (path.startsWith('/api/v1/')) {
      const r = await api(c, method, path, url.searchParams, { raw: () => readBody(req), headers: req.headers });
      if (r) return json(res, r.status, r.body, r.headers);
    }

    throw new HttpError(404, 'not found');
  }

  /** The REST API as an in-process client for MCP tools: same checks, limits and audit as HTTP. */
  function mcpApi(mc: Caller): ApiCall {
    return async (method, pathAndQuery, body) => {
      const u = new URL(pathAndQuery, 'http://local');
      try {
        const r = await api(mc, method, u.pathname, u.searchParams, { raw: async () => Buffer.from(body === undefined ? '' : JSON.stringify(body)), headers: {} });
        return r ?? { status: 404, body: { error: 'not found' } };
      } catch (e) {
        if (e instanceof HttpError) return { status: e.status, body: { error: e.message } };
        if (e instanceof SyntaxError) return { status: 400, body: { error: e.message } };
        log(`mcp error ${method} ${pathAndQuery}: ${(e as Error).stack ?? e}`);
        return { status: 500, body: { error: 'internal error' } };
      }
    };
  }

  /**
   * The REST API (/api/v1/*), shared by the HTTP handler and the MCP endpoint, so both apply the
   * same validation, rate limits, admin checks and audit log. Returns undefined for unknown routes.
   */
  async function api(c: Caller, method: string, path: string, search: URLSearchParams, input: ApiInput): Promise<ApiResult | undefined> {
    let m: RegExpExecArray | null;
    if (method === 'GET' && path === '/api/v1/repos') return { status: 200, body: { repos: store.repos() } };

    // Stateless analysis of uploaded reports (any supported format), optionally against mirrored history.
    if (method === 'POST' && path === '/api/v1/analyze') {
      const body = JSON.parse((await input.raw()).toString('utf8') || '{}') as { repo?: string; sha?: string; reports?: Array<{ name: string; content: string; attempt?: number }>; settings?: Partial<TestSettings>; useHistory?: boolean; store?: boolean };
      const repo = body.repo ?? 'adhoc/analysis';
      if (!REPO.test(repo)) throw new HttpError(400, 'repo must be owner/name');
      if (!Array.isArray(body.reports) || !body.reports.length) throw new HttpError(400, 'reports: [{ name, content }] required');
      // Storing uploaded results into a repository's history is admin-only: the public must not be able to rewrite it.
      if (body.store) needAdmin(c, input.headers['x-flakeprint-csrf'] ?? '');
      limit(c, 'analyze');
      const settings: TestSettings = { workflow: 'api', job: 'analyze', os: 'unknown', arch: 'unknown', ...body.settings };
      const sha = /^[0-9a-f]{7,64}$/i.test(body.sha ?? '') ? body.sha!.toLowerCase() : '0'.repeat(40);
      const runId = String(Date.now());
      // Reports can carry `attempt` (1, 2, …): each attempt becomes its own execution of the same commit
      // and settings, so a failed run and its re-run show up as a same-commit FAIL→PASS flip.
      const byAttempt = new Map<number, Array<{ name: string; content: string }>>();
      for (const r of body.reports.slice(0, 200)) {
        const n = Math.min(20, Math.max(1, Math.round(Number(r.attempt) || 1)));
        byAttempt.set(n, [...(byAttempt.get(n) ?? []), r]);
      }
      const t0 = Date.now();
      const built = [...byAttempt.entries()].sort((a, b) => a[0] - b[0]).map(([n, reports]) => {
        const parsed = reports.map((r) => parseReport(String(r.content), String(r.name)));
        const results = buildResults(parsed);
        const shard: AttemptShard = {
          attempt: { schema: 'flakeprint.attempt/v1', detectorVersion: DETECTOR_VERSION, repo, sha, ref: 'refs/heads/api', event: 'api', runId, runAttempt: n, workflow: settings.workflow, job: settings.job, jobKey: jobKey(settings), settings, settingsKey: settingsKey(settings), links: { run: `api://${runId}`, attempt: `api://${runId}/${n}` }, testOutcome: countResults(results).failed ? 'failure' : 'success', recordedAt: new Date(t0 + n * 1000).toISOString(), counts: countResults(results), reports: parsed.map((r) => r.source ?? '') },
          results,
        };
        return { shard, formats: parsed.map((r) => r.format) };
      });
      const shards = built.map((b) => b.shard);
      const formats = built.flatMap((b) => b.formats);
      const results = shards.flatMap((x) => x.results);
      const hist = body.useHistory === false ? [] : store.shards(repo);
      const all = [...shards, ...hist];
      const report = analyze(applyRenames(all, detectRenames(all)), { repo, sha });
      const risk = predictFlakeRisk(buildTestStats(all), new Set(results.map((r) => r.testId)));
      const id = store.saveAnalysis(repo, sha, report.counts, report);
      if (body.store) for (const x of shards) store.putShard(repo, x);
      audit(c, 'analyze', repo, { reports: formats.length, attempts: shards.length, tests: results.length, stored: !!body.store });
      return { status: 200, body: { id, formats, attempts: shards.length, report, flakeRisk: risk } };
    }

    // Explain facts computed by a client that already holds the history (the dashboard).
    if (method === 'POST' && path === '/api/v1/explain') {
      const b = JSON.parse((await input.raw()).toString('utf8') || '{}') as { repo?: string; facts?: ReturnType<typeof evidenceFacts> };
      if (!b.repo || !REPO.test(b.repo) || !b.facts?.test?.id) throw new HttpError(400, 'repo and facts required');
      if (JSON.stringify(b.facts).length > 200_000) throw new HttpError(413, 'facts too large');
      return { status: 200, body: await explainFacts(c, b.repo, evidenceKey(b.facts).slice(0, 16), b.facts, 'client-facts') };
    }

    // Propose a minimal fix for one test file sent by the client. Nothing is written anywhere: the
    // client checks that the edits apply and opens any PR with the user's own GitHub token.
    if (method === 'POST' && path === '/api/v1/fix') {
      const b = JSON.parse((await input.raw()).toString('utf8') || '{}') as { repo?: unknown; facts?: ReturnType<typeof evidenceFacts>; path?: unknown; content?: unknown };
      if (typeof b.repo !== 'string' || !REPO.test(b.repo)) throw new HttpError(400, 'repo must be owner/name');
      if (!b.facts || typeof b.facts !== 'object' || Array.isArray(b.facts) || typeof b.facts.test?.id !== 'string') throw new HttpError(400, 'facts (as for /api/v1/explain) required');
      if (JSON.stringify(b.facts).length > 200_000) throw new HttpError(413, 'facts too large');
      const p = b.path;
      if (typeof p !== 'string' || !p || p.length > 300 || /^[\\/]|^[A-Za-z]:|\0/.test(p) || p.split(/[\\/]/).includes('..')) throw new HttpError(400, 'path must be a relative file path (no "..", no leading "/", at most 300 characters)');
      const text = b.content;
      if (typeof text !== 'string' || !text.trim() || text.length > 40_000 || text.includes('\0') || text.replace(/\n$/, '').split('\n').length > 400) throw new HttpError(400, 'content must be the text of the test file (at most 400 lines and 40000 characters, no NUL bytes)');
      const key = sha256Hex(JSON.stringify([b.facts, p, text])).slice(0, 24);
      const cached = store.cachedExplanation(b.repo, 'fix', key);
      if (cached) return { status: 200, body: { ...(cached as object), cached: true } };
      if (cfg.gemini || cfg.local) limit(c, 'ai');
      const r = await proposeFix(cfg.gemini, b.facts, p, text, cfg.aiModel, cfg.local);
      if (r.fix) store.saveExplanation(b.repo, 'fix', key, r);
      audit(c, 'fix-proposal', `${b.repo}#${b.facts.test.id}`, { ai: r.aiStatus, path: p, edits: r.fix?.edits.length ?? 0 });
      return { status: 200, body: r };
    }

    if ((m = /^\/api\/v1\/repos\/([^/]+\/[^/]+)\/(ingest|sync|overview|tests|analytics|stress)$/.exec(path))) {
      const repo = decodeURIComponent(m[1]!);
      if (!REPO.test(repo)) throw new HttpError(400, 'bad repo');
      const what = m[2]!;
      if (method === 'POST' && what === 'ingest') {
        // Writing history directly is admin-only (CI uses the data branch + webhook/sync instead).
        needAdmin(c, input.headers['x-flakeprint-csrf'] ?? '');
        // Body: newline-separated base64 of .ndjson.gz shards (as written to the data branch).
        const lines = (await input.raw()).toString('utf8').split(/\s+/).filter(Boolean);
        let added = 0;
        const errors: string[] = [];
        for (const l of lines.slice(0, 1000)) {
          try {
            const s = decodeShard(Buffer.from(l, 'base64'));
            if (s.attempt.repo.toLowerCase() !== repo.toLowerCase()) throw new Error(`shard is for ${s.attempt.repo}`);
            if (store.putShard(repo, s)) added++;
          } catch (e) {
            errors.push((e as Error).message);
          }
        }
        audit(c, 'ingest', repo, { added, errors: errors.length });
        return { status: errors.length && !added ? 400 : 200, body: { added, duplicates: lines.length - added - errors.length, errors: errors.slice(0, 10) } };
      }
      if (method === 'POST' && what === 'sync') {
        if (!cfg.githubToken) throw new HttpError(503, 'GITHUB_TOKEN is not configured');
        limit(c, 'sync');
        const job = store.enqueue('sync', repo, { reason: 'api' });
        audit(c, 'sync', repo);
        void work();
        return { status: 202, body: { job } };
      }
      if (method === 'POST' && what === 'stress') {
        if (!cfg.githubToken) throw new HttpError(503, 'GITHUB_TOKEN is not configured');
        const b = JSON.parse((await input.raw()).toString('utf8') || '{}') as Record<string, unknown>;
        const target = cfg.stressRepo ?? repo;
        const ref = String(b.ref ?? 'main');
        if (!/^[A-Za-z0-9._/-]{1,100}$/.test(ref) || ref.includes('..')) throw new HttpError(400, 'bad ref');
        const inputs: Record<string, string> = {};
        if (b.runs !== undefined) inputs.runs = String(Math.min(10, Math.max(1, Math.round(Number(b.runs) || 1))));
        // The command runs on the repository's Actions runners, so only admins may change it.
        // Public callers get the command, directory and report glob configured in the workflow.
        const custom = ['command', 'working-directory', 'results'].filter((k) => b[k] !== undefined);
        if (custom.length) {
          needAdmin(c, input.headers['x-flakeprint-csrf'] ?? '');
          for (const k of custom) inputs[k] = String(b[k]).slice(0, 500);
        }
        limit(c, 'stress');
        const job = store.enqueue('stress', repo, { repo: target, ref, inputs });
        audit(c, 'stress', repo, { target, ref, inputs });
        void work();
        return { status: 202, body: { job, note: `dispatches ${cfg.stressWorkflow} on ${target}; poll /api/v1/jobs/${job}` } };
      }
      if (method !== 'GET') throw new HttpError(405, 'method not allowed');
      const h = history(repo);
      if (what === 'overview') return { status: 200, body: { repo, overview: repoOverview(h.shards, h.stats), flakeRisk: predictFlakeRisk(h.stats), debt: flakeDebt(h.stats, (s) => h.health.get(s.idHash) ?? 'healthy') } };
      if (what === 'tests') {
        const state = search.get('state');
        return { status: 200, body: { repo, tests: h.stats.map((s) => statsRow(s, h.health.get(s.idHash))).filter((r) => !state || r.health === state) } };
      }
      if (what === 'analytics') {
        const period = (['day', 'week', 'month'] as const).find((x) => x === search.get('period')) ?? 'week';
        return { status: 200, body: { repo, period, series: periodSeries(h.shards, period), branches: compareBy(h.shards, 'branch'), environments: compareBy(h.shards, 'os'), settings: compareBy(h.shards, 'settings') } };
      }
    }

    if ((m = /^\/api\/v1\/repos\/([^/]+\/[^/]+)\/tests\/([0-9a-f]{8,32})(\/explain|\/ticket)?$/.exec(path))) {
      const repo = decodeURIComponent(m[1]!);
      if (!REPO.test(repo)) throw new HttpError(400, 'bad repo');
      const sub = m[3];
      const h = history(repo);
      const s = h.stats.find((x) => x.idHash === m![2]);
      if (!s) throw new HttpError(404, 'test not found');
      const health = h.health.get(s.idHash) ?? 'healthy';
      if (!sub && method === 'GET') return { status: 200, body: { repo, test: statsRow(s, health), advice: recommend(s, health), timeline: s.timeline.slice(-100) } };
      if (sub === '/explain' && method === 'POST') {
        const wait = Number(search.get('wait'));
        return { status: 200, body: await explainFacts(c, repo, s.idHash, evidenceFacts(s, health), 'history', wait > 0 ? Math.min(55, wait) * 1000 : undefined) };
      }
      if (sub === '/ticket' && method === 'POST') {
        const b = JSON.parse((await input.raw()).toString('utf8') || '{}') as { provider?: string };
        const fn = b.provider === 'linear' ? createLinear : b.provider === 'jira' ? createJira : undefined;
        if (!fn) throw new HttpError(400, 'provider must be jira or linear');
        // One ticket per test and provider: a repeat returns the existing one instead of a duplicate.
        const target = `${repo.toLowerCase()}#${s.idHash}#${b.provider}`;
        const existing = store.lastAuditDetail('ticket', target);
        if (existing) return { status: 200, body: { ...(existing as object), existing: true } };
        limit(c, 'ticket');
        try {
          const t = await fn(cfg.env, s, repo, fetchImpl);
          audit(c, 'ticket', target, t);
          return { status: 201, body: t };
        } catch (e) {
          throw new HttpError(/not configured/.test((e as Error).message) ? 503 : 502, (e as Error).message);
        }
      }
      throw new HttpError(405, 'method not allowed');
    }

    if ((m = /^\/api\/v1\/orgs\/([A-Za-z0-9_.-]{1,100})\/overview$/.exec(path)) && method === 'GET') {
      const org = m[1]!;
      const repos = store.repos(org);
      const rows = repos.map((r) => {
        const h = history(r.repo);
        const o = repoOverview(h.shards, h.stats);
        return { repo: r.repo, tracked: o.tracked, flaky: o.flaky, broken: o.broken, critical: o.critical, ciMinutesLost: o.ciMinutesLost, lastRecordedAt: o.lastRecordedAt ?? null };
      });
      const sum = (k: 'tracked' | 'flaky' | 'broken' | 'critical' | 'ciMinutesLost') => Math.round(rows.reduce((t, r) => t + r[k], 0) * 100) / 100;
      return { status: 200, body: { org, totals: { repos: rows.length, tracked: sum('tracked'), flaky: sum('flaky'), broken: sum('broken'), critical: sum('critical'), ciMinutesLost: sum('ciMinutesLost') }, repos: rows.sort((a, b) => b.flaky - a.flaky) } };
    }

    if ((m = /^\/api\/v1\/jobs\/(\d+)$/.exec(path)) && method === 'GET') {
      const job = store.job(Number(m[1]));
      if (!job) throw new HttpError(404, 'job not found');
      const run = job.kind === 'stress' && (job.result as { runId?: number } | undefined)?.runId ? await gh.run(String(job.payload.repo), (job.result as { runId: number }).runId) : undefined;
      return { status: 200, body: { job, ...(run?.status === 200 ? { run: run.body } : {}) } };
    }

    if (method === 'GET' && path === '/api/v1/audit') {
      needAdmin(c);
      return { status: 200, body: { audit: store.auditLog(Number(search.get('limit') ?? 100)) } };
    }
    if (method === 'POST' && path === '/api/v1/admin/prune') {
      needAdmin(c, input.headers['x-flakeprint-csrf'] ?? '');
      const job = store.enqueue('prune', undefined, { days: cfg.retentionDays });
      audit(c, 'prune', undefined, { days: cfg.retentionDays });
      void work();
      return { status: 202, body: { job } };
    }

    return undefined;
  }

  const handler = (req: IncomingMessage, res: ServerResponse) => {
    handle(req, res).catch((e: unknown) => {
      const status = e instanceof HttpError ? e.status : e instanceof SyntaxError ? 400 : 500;
      if (status === 500) log(`error ${req.method} ${req.url}: ${(e as Error).stack ?? e}`);
      if (!res.headersSent) json(res, status, { error: status === 500 ? 'internal error' : (e as Error).message }, e instanceof HttpError ? e.headers : {});
      else res.end();
    });
  };

  return { handler, store, work, close: () => store.db.close() };
}
