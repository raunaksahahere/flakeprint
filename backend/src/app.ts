import type { IncomingMessage, ServerResponse } from 'node:http';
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
  statsRow,
  testHealth,
} from '@flakeprint/core';
import type { AttemptShard, TestSettings } from '@flakeprint/core';
import { evidenceFacts, evidenceKey, explain } from './ai.ts';
import { allows, authenticate, parseKeys, verifyGithubSignature } from './auth.ts';
import type { Principal, Role } from './auth.ts';
import { Store } from './db.ts';
import { GitHub } from './github.ts';
import { statusPage } from './page.ts';
import { createJira, createLinear } from './tickets.ts';

export interface AppConfig {
  dbPath: string;
  apiKeys?: string;
  webhookSecret?: string;
  githubToken?: string;
  githubApiUrl: string;
  dataBranch: string;
  gemini?: GoogleGenAI;
  aiModel?: string;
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
    ...(env.FLAKEPRINT_API_KEYS ? { apiKeys: env.FLAKEPRINT_API_KEYS } : {}),
    ...(env.GITHUB_WEBHOOK_SECRET ? { webhookSecret: env.GITHUB_WEBHOOK_SECRET } : {}),
    ...(env.GITHUB_TOKEN ? { githubToken: env.GITHUB_TOKEN } : {}),
    githubApiUrl: (env.GITHUB_API_URL ?? 'https://api.github.com').replace(/\/$/, ''),
    dataBranch: env.FLAKEPRINT_DATA_BRANCH ?? 'flakeprint-data',
    // Without a Gemini API key (Google AI Studio), AI explanations are off.
    ...(env.GEMINI_API_KEY ? { gemini: new GoogleGenAI({ apiKey: env.GEMINI_API_KEY }) } : {}),
    ...(env.FLAKEPRINT_AI_MODEL ? { aiModel: env.FLAKEPRINT_AI_MODEL } : {}),
    stressWorkflow: env.FLAKEPRINT_STRESS_WORKFLOW ?? 'stress.yml',
    ...(env.FLAKEPRINT_STRESS_REPO ? { stressRepo: env.FLAKEPRINT_STRESS_REPO } : {}),
    retentionDays: Number(env.FLAKEPRINT_RETENTION_DAYS ?? 180),
    publicStatus: env.FLAKEPRINT_PUBLIC_STATUS !== 'false',
    env,
  };
}

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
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

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(JSON.stringify(body));
}

export function createApp(cfg: AppConfig) {
  const store = new Store(cfg.dbPath);
  const keys = parseKeys(cfg.apiKeys);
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

  function need(req: IncomingMessage, role: Role, repo?: string): Principal {
    const p = authenticate(keys, req.headers.authorization);
    if (!p) throw new HttpError(401, 'missing or invalid API key');
    if (!allows(p, role, repo)) throw new HttpError(403, `requires role ${role}${repo ? ` on ${repo}` : ''}`);
    return p;
  }

  function audit(req: IncomingMessage, p: Principal, action: string, target?: string, detail?: unknown) {
    store.audit({ actor: p.name, role: p.role, action, ...(target ? { target } : {}), ...(detail !== undefined ? { detail } : {}), ip: String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0]!.trim() });
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://local');
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const method = req.method ?? 'GET';
    let m: RegExpExecArray | null;

    if (method === 'GET' && path === '/healthz') return json(res, 200, { status: 'ok', detector: DETECTOR_VERSION, startedAt, ...store.stats(), ai: !!cfg.gemini, github: !!cfg.githubToken, webhooks: !!cfg.webhookSecret });

    if (method === 'GET' && path === '/') {
      if (!cfg.publicStatus) return json(res, 200, { service: 'flakeprint-backend', detector: DETECTOR_VERSION });
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'", 'x-frame-options': 'DENY' });
      return void res.end(statusPage({ startedAt, stats: store.stats(), repos: store.repos(), jobs: store.recentJobs(15), analyses: store.recentAnalyses(10), ai: !!cfg.gemini, github: !!cfg.githubToken, webhooks: !!cfg.webhookSecret, detector: DETECTOR_VERSION }));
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

    if (method === 'GET' && path === '/api/v1/repos') {
      const p = need(req, 'viewer');
      return json(res, 200, { repos: store.repos().filter((r) => allows(p, 'viewer', r.repo)) });
    }

    // Stateless analysis of uploaded reports (any supported format), optionally against mirrored history.
    if (method === 'POST' && path === '/api/v1/analyze') {
      const body = JSON.parse((await readBody(req)).toString('utf8') || '{}') as { repo?: string; sha?: string; reports?: Array<{ name: string; content: string }>; settings?: Partial<TestSettings>; useHistory?: boolean; store?: boolean };
      const repo = body.repo ?? 'adhoc/analysis';
      if (!REPO.test(repo)) throw new HttpError(400, 'repo must be owner/name');
      const p = need(req, 'analyst', repo);
      if (!Array.isArray(body.reports) || !body.reports.length) throw new HttpError(400, 'reports: [{ name, content }] required');
      const parsed = body.reports.slice(0, 200).map((r) => parseReport(String(r.content), String(r.name)));
      const results = buildResults(parsed);
      const settings: TestSettings = { workflow: 'api', job: 'analyze', os: 'unknown', arch: 'unknown', ...body.settings };
      const sha = /^[0-9a-f]{7,64}$/i.test(body.sha ?? '') ? body.sha!.toLowerCase() : '0'.repeat(40);
      const runId = String(Date.now());
      const shard: AttemptShard = {
        attempt: { schema: 'flakeprint.attempt/v1', detectorVersion: DETECTOR_VERSION, repo, sha, ref: 'refs/heads/api', event: 'api', runId, runAttempt: 1, workflow: settings.workflow, job: settings.job, jobKey: jobKey(settings), settings, settingsKey: settingsKey(settings), links: { run: `api://${runId}`, attempt: `api://${runId}/1` }, testOutcome: countResults(results).failed ? 'failure' : 'success', recordedAt: new Date().toISOString(), counts: countResults(results), reports: parsed.map((r) => r.source ?? '') },
        results,
      };
      const hist = body.useHistory === false ? [] : store.shards(repo);
      const all = [shard, ...hist];
      const report = analyze(applyRenames(all, detectRenames(all)), { repo, sha });
      const risk = predictFlakeRisk(buildTestStats(all), new Set(results.map((r) => r.testId)));
      const id = store.saveAnalysis(repo, sha, report.counts, report);
      if (body.store) store.putShard(repo, shard);
      audit(req, p, 'analyze', repo, { reports: parsed.length, tests: results.length, stored: !!body.store });
      return json(res, 200, { id, formats: parsed.map((r) => r.format), report, flakeRisk: risk });
    }

    // Explain facts computed by a client that already holds the history (the dashboard).
    if (method === 'POST' && path === '/api/v1/explain') {
      const b = JSON.parse((await readBody(req)).toString('utf8') || '{}') as { repo?: string; facts?: ReturnType<typeof evidenceFacts> };
      if (!b.repo || !REPO.test(b.repo) || !b.facts?.test?.id) throw new HttpError(400, 'repo and facts required');
      const p = need(req, 'analyst', b.repo);
      const key = evidenceKey(b.facts);
      const idHash = key.slice(0, 16);
      const cached = store.cachedExplanation(b.repo, idHash, key);
      if (cached) return json(res, 200, { ...(cached as object), cached: true });
      const e = await explain(cfg.gemini, b.facts, cfg.aiModel);
      if (e.ai) store.saveExplanation(b.repo, idHash, key, e);
      audit(req, p, 'explain', `${b.repo}#${b.facts.test.id}`, { ai: !!e.ai, refused: !!e.refused, source: 'client-facts' });
      return json(res, 200, e);
    }

    if ((m = /^\/api\/v1\/repos\/([^/]+\/[^/]+)\/(ingest|sync|overview|tests|analytics|stress)$/.exec(path))) {
      const repo = decodeURIComponent(m[1]!);
      if (!REPO.test(repo)) throw new HttpError(400, 'bad repo');
      const what = m[2]!;
      if (method === 'POST' && what === 'ingest') {
        const p = need(req, 'maintainer', repo);
        // Body: newline-separated base64 of .ndjson.gz shards (as written to the data branch).
        const lines = (await readBody(req)).toString('utf8').split(/\s+/).filter(Boolean);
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
        audit(req, p, 'ingest', repo, { added, errors: errors.length });
        return json(res, errors.length && !added ? 400 : 200, { added, duplicates: lines.length - added - errors.length, errors: errors.slice(0, 10) });
      }
      if (method === 'POST' && what === 'sync') {
        const p = need(req, 'maintainer', repo);
        if (!cfg.githubToken) throw new HttpError(503, 'GITHUB_TOKEN is not configured');
        const job = store.enqueue('sync', repo, { reason: 'api' });
        audit(req, p, 'sync', repo);
        void work();
        return json(res, 202, { job });
      }
      if (method === 'POST' && what === 'stress') {
        const p = need(req, 'maintainer', repo);
        if (!cfg.githubToken) throw new HttpError(503, 'GITHUB_TOKEN is not configured');
        const b = JSON.parse((await readBody(req)).toString('utf8') || '{}') as Record<string, unknown>;
        const target = cfg.stressRepo ?? repo;
        const inputs: Record<string, string> = {};
        for (const k of ['command', 'working-directory', 'results', 'runs']) if (b[k] !== undefined) inputs[k] = String(b[k]).slice(0, 500);
        const job = store.enqueue('stress', repo, { repo: target, ref: String(b.ref ?? 'main'), inputs });
        audit(req, p, 'stress', repo, { target, inputs });
        void work();
        return json(res, 202, { job, note: `dispatches ${cfg.stressWorkflow} on ${target}; poll /api/v1/jobs/${job}` });
      }
      if (method !== 'GET') throw new HttpError(405, 'method not allowed');
      need(req, 'viewer', repo);
      const h = history(repo);
      if (what === 'overview') return json(res, 200, { repo, overview: repoOverview(h.shards, h.stats), flakeRisk: predictFlakeRisk(h.stats), debt: flakeDebt(h.stats, (s) => h.health.get(s.idHash) ?? 'healthy') });
      if (what === 'tests') {
        const state = url.searchParams.get('state');
        return json(res, 200, { repo, tests: h.stats.map((s) => statsRow(s, h.health.get(s.idHash))).filter((r) => !state || r.health === state) });
      }
      if (what === 'analytics') {
        const period = (['day', 'week', 'month'] as const).find((x) => x === url.searchParams.get('period')) ?? 'week';
        return json(res, 200, { repo, period, series: periodSeries(h.shards, period), branches: compareBy(h.shards, 'branch'), environments: compareBy(h.shards, 'os'), settings: compareBy(h.shards, 'settings') });
      }
    }

    if ((m = /^\/api\/v1\/repos\/([^/]+\/[^/]+)\/tests\/([0-9a-f]{8,32})(\/explain|\/ticket)?$/.exec(path))) {
      const repo = decodeURIComponent(m[1]!);
      if (!REPO.test(repo)) throw new HttpError(400, 'bad repo');
      const sub = m[3];
      const p = need(req, sub ? 'analyst' : 'viewer', repo);
      const h = history(repo);
      const s = h.stats.find((x) => x.idHash === m![2]);
      if (!s) throw new HttpError(404, 'test not found');
      const health = h.health.get(s.idHash) ?? 'healthy';
      if (!sub && method === 'GET') return json(res, 200, { repo, test: statsRow(s, health), advice: recommend(s, health), timeline: s.timeline.slice(-100) });
      if (sub === '/explain' && method === 'POST') {
        const facts = evidenceFacts(s, health);
        const key = evidenceKey(facts);
        const cached = store.cachedExplanation(repo, s.idHash, key);
        if (cached) return json(res, 200, { ...(cached as object), cached: true });
        const e = await explain(cfg.gemini, facts, cfg.aiModel);
        if (e.ai) store.saveExplanation(repo, s.idHash, key, e);
        audit(req, p, 'explain', `${repo}#${s.idHash}`, { ai: !!e.ai, refused: !!e.refused });
        return json(res, 200, e);
      }
      if (sub === '/ticket' && method === 'POST') {
        const b = JSON.parse((await readBody(req)).toString('utf8') || '{}') as { provider?: string };
        const fn = b.provider === 'linear' ? createLinear : b.provider === 'jira' ? createJira : undefined;
        if (!fn) throw new HttpError(400, 'provider must be jira or linear');
        try {
          const t = await fn(cfg.env, s, repo, cfg.fetchImpl ?? fetch);
          audit(req, p, 'ticket', `${repo}#${s.idHash}`, t);
          return json(res, 201, t);
        } catch (e) {
          throw new HttpError(/not configured/.test((e as Error).message) ? 503 : 502, (e as Error).message);
        }
      }
      throw new HttpError(405, 'method not allowed');
    }

    if ((m = /^\/api\/v1\/orgs\/([A-Za-z0-9_.-]{1,100})\/overview$/.exec(path)) && method === 'GET') {
      const p = need(req, 'viewer');
      const org = m[1]!;
      const repos = store.repos(org).filter((r) => allows(p, 'viewer', r.repo));
      const rows = repos.map((r) => {
        const h = history(r.repo);
        const o = repoOverview(h.shards, h.stats);
        return { repo: r.repo, tracked: o.tracked, flaky: o.flaky, broken: o.broken, critical: o.critical, ciMinutesLost: o.ciMinutesLost, lastRecordedAt: o.lastRecordedAt ?? null };
      });
      const sum = (k: 'tracked' | 'flaky' | 'broken' | 'critical' | 'ciMinutesLost') => Math.round(rows.reduce((t, r) => t + r[k], 0) * 100) / 100;
      return json(res, 200, { org, totals: { repos: rows.length, tracked: sum('tracked'), flaky: sum('flaky'), broken: sum('broken'), critical: sum('critical'), ciMinutesLost: sum('ciMinutesLost') }, repos: rows.sort((a, b) => b.flaky - a.flaky) });
    }

    if ((m = /^\/api\/v1\/jobs\/(\d+)$/.exec(path)) && method === 'GET') {
      need(req, 'viewer');
      const job = store.job(Number(m[1]));
      if (!job) throw new HttpError(404, 'job not found');
      const run = job.kind === 'stress' && (job.result as { runId?: number } | undefined)?.runId ? await gh.run(String(job.payload.repo), (job.result as { runId: number }).runId) : undefined;
      return json(res, 200, { job, ...(run?.status === 200 ? { run: run.body } : {}) });
    }

    if (method === 'GET' && path === '/api/v1/audit') {
      need(req, 'admin');
      return json(res, 200, { audit: store.auditLog(Number(url.searchParams.get('limit') ?? 100)) });
    }
    if (method === 'POST' && path === '/api/v1/admin/prune') {
      const p = need(req, 'admin');
      const job = store.enqueue('prune', undefined, { days: cfg.retentionDays });
      audit(req, p, 'prune', undefined, { days: cfg.retentionDays });
      void work();
      return json(res, 202, { job });
    }

    throw new HttpError(404, 'not found');
  }

  const handler = (req: IncomingMessage, res: ServerResponse) => {
    handle(req, res).catch((e: unknown) => {
      const status = e instanceof HttpError ? e.status : e instanceof SyntaxError ? 400 : 500;
      if (status === 500) log(`error ${req.method} ${req.url}: ${(e as Error).stack ?? e}`);
      if (!res.headersSent) json(res, status, { error: status === 500 ? 'internal error' : (e as Error).message });
      else res.end();
    });
  };

  return { handler, store, work, close: () => store.db.close() };
}
