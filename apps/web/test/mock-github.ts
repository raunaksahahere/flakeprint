/**
 * A small fake of github.com + api.github.com for tests: OAuth (with PKCE check), user
 * installations, installation repositories, workflow runs/attempts/jobs, git trees/blobs, ETags.
 */
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { buildResults, countResults, encodeShard, jobKey, parseJUnitXml, settingsKey, shardPath } from '@flakeprint/core';
import type { AttemptShard, TestSettings } from '@flakeprint/core';

export const CLIENT_ID = 'Iv1.testclient';
export const CLIENT_SECRET = 'test-client-secret';
export const OWNER = 'acme';
export const SHA = 'c0ffee0000000000000000000000000000000001';
export const RUN_ID = 9001;

export interface MockJobPhase {
  status: 'queued' | 'in_progress' | 'completed';
  conclusion: string | null;
  steps: Array<{ name: string; status: string; conclusion: string | null }>;
}

export interface MockState {
  baseUrl: string;
  /** Repos returned per installation (GitHub's intersection for the user). */
  installations: Record<number, string[]>;
  /** Repos the token could read directly but that are NOT in any installation. */
  extraReadable: string[];
  runAttempt: number;
  runStatus: 'queued' | 'in_progress' | 'completed';
  runConclusion: string | null;
  /** Job phase per attempt. */
  jobs: Record<number, MockJobPhase>;
  /** Files on the flakeprint-data branch, or undefined if the branch does not exist. */
  dataBranch: Map<string, Buffer> | undefined;
  requests: Array<{ method: string; path: string; status: number; auth?: string }>;
  tokenExpiresIn?: number;
  issuedCodes: Map<string, { challenge: string; redirectUri: string }>;
  tokens: Set<string>;
  refreshTokens: Set<string>;
  /** Files on the default branch (contents API). */
  files: Map<string, string>;
  /** Login returned by /user (default octo-dev). */
  login?: string;
  /** Repositories where the signed-in user has no push permission. */
  noPush: Set<string>;
  /** Every write to GitHub and every backend sync/fix call: method, path, parsed body, token. */
  writes: Array<{ method: string; path: string; body: any; auth?: string }>;
  /** Fail a request with this status, keyed by "METHOD /repos/owner/name/rest". */
  failures: Record<string, number>;
  /** Issues and PRs (one number space) as the issues API returns them. */
  issues: Array<{ number: number; title: string; body: string; state: 'open' | 'closed'; draft?: boolean; pull_request?: { merged_at: string | null }; user: { login: string }; labels: Array<{ name: string }>; html_url: string; created_at: string; head?: string; base?: string }>;
  labels: Set<string>;
  branches: Map<string, string>;
  /** Commits made with the contents API. */
  commits: Array<{ branch: string; path: string; content: string; sha: string; message: string }>;
  /** Runs of stress.yml, or undefined when the repository has no such workflow. */
  stressRuns: Array<Record<string, unknown>> | undefined;
  /** The fake backend's answer to POST /api/v1/fix. */
  fixAnswer: unknown;
  /** total_count for GET /search/issues (the user's open fix PRs across all repos). */
  searchOpenFixPrs: number;
}

function etagOf(body: string) {
  return `"${createHash('sha1').update(body).digest('hex')}"`;
}

function gitBlobSha(buf: Buffer) {
  return createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');
}

function send(req: IncomingMessage, res: ServerResponse, status: number, body: unknown, state: MockState) {
  const text = JSON.stringify(body);
  const etag = etagOf(text);
  if (status === 200 && req.headers['if-none-match'] === etag) {
    res.writeHead(304, { etag });
    res.end();
    state.requests.at(-1)!.status = 304;
    return;
  }
  res.writeHead(status, { 'content-type': 'application/json', etag });
  res.end(text);
  state.requests.at(-1)!.status = status;
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

function repoJson(fullName: string, baseUrl: string) {
  const [owner, name] = fullName.split('/');
  return { id: Math.abs(createHash('md5').update(fullName).digest().readInt32BE(0)), full_name: fullName, name, owner: { login: owner }, private: name === 'api', html_url: `${baseUrl}/${fullName}`, default_branch: 'main' };
}

function runJson(state: MockState, attempt: number) {
  const latest = attempt === state.runAttempt;
  return {
    id: RUN_ID, name: 'ci', display_title: 'Add checkout', run_number: 12, run_attempt: attempt,
    status: latest ? state.runStatus : 'completed', conclusion: latest ? state.runConclusion : 'failure',
    head_sha: SHA, head_branch: 'main', event: 'push', html_url: `${state.baseUrl}/${OWNER}/shop/actions/runs/${RUN_ID}`,
    created_at: '2026-11-28T10:00:00Z', updated_at: new Date().toISOString(), path: '.github/workflows/ci.yml',
  };
}

export function demoShard(attempt: number, base: string): AttemptShard {
  const flaky = attempt === 1 ? '<failure message="webhook not received within 500ms (attempt 1)">at t (test/demo.test.js:18:10)</failure>' : '';
  const xml = `<testsuites>
    <testcase classname="test" name="cart total adds line items" file="test/demo.test.js" time="0.001"/>
    <testcase classname="test" name="demo flaky: payment webhook arrives before timeout" file="test/demo.test.js" time="0.001">${flaky}</testcase>
    <testcase classname="test" name="demo control: always broken (applies 10% discount)" file="test/demo.test.js" time="0.001"><failure message="Expected values to be strictly equal: 90 !== 80">at t (test/demo.test.js:24:10)</failure></testcase>
  </testsuites>`;
  const results = buildResults([parseJUnitXml(xml, 'reports/junit-demo.xml')]);
  const settings: TestSettings = { workflow: '.github/workflows/ci.yml', job: 'test', os: 'Linux', arch: 'X64' };
  const run = `${base}/${OWNER}/shop/actions/runs/${RUN_ID}`;
  return {
    attempt: {
      schema: 'flakeprint.attempt/v1', detectorVersion: 'flakeprint-detector/0.1.0', repo: `${OWNER}/shop`, sha: SHA, ref: 'refs/heads/main', event: 'push',
      runId: String(RUN_ID), runAttempt: attempt, runNumber: 12, workflow: settings.workflow, job: 'test', jobKey: jobKey(settings), settings,
      settingsKey: settingsKey(settings), links: { run, attempt: `${run}/attempts/${attempt}`, job: `${run}/job/${7000 + attempt}` },
      testOutcome: 'failure', recordedAt: `2026-11-28T10:0${attempt}:00.000Z`, counts: countResults(results), reports: ['reports/junit-demo.xml'],
    },
    results,
  };
}

export function addShard(state: MockState, shard: AttemptShard) {
  state.dataBranch ??= new Map();
  state.dataBranch.set(shardPath(shard.attempt), encodeShard(shard));
}

export async function startMockGitHub(): Promise<{ state: MockState; close: () => Promise<void>; server: Server }> {
  const state: MockState = {
    baseUrl: '',
    installations: { 1: [`${OWNER}/shop`, `${OWNER}/api`], 2: [`${OWNER}/shop`, 'other/lib'] },
    extraReadable: [`${OWNER}/secret`],
    runAttempt: 1,
    runStatus: 'in_progress',
    runConclusion: null,
    jobs: {},
    dataBranch: undefined,
    requests: [],
    issuedCodes: new Map(),
    tokens: new Set(),
    refreshTokens: new Set(),
    files: new Map([
      ['.github/CODEOWNERS', '* @acme/everyone\ntest/ @acme/qa\n'],
      ['.github/workflows/ci.yml', 'name: ci\non: [push]\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v7\n      - id: tests\n        run: npm test\n'],
    ]),
    noPush: new Set(),
    writes: [],
    failures: {},
    issues: [],
    labels: new Set(),
    branches: new Map(),
    commits: [],
    stressRuns: undefined,
    fixAnswer: { aiStatus: 'down', model: null, fix: null, disclaimer: 'AI is down' },
    searchOpenFixPrs: 0,
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', state.baseUrl);
    const path = url.pathname;
    const auth = req.headers.authorization;
    state.requests.push({ method: req.method ?? 'GET', path: path + url.search, status: 0, ...(auth ? { auth } : {}) });

    // ---- github.com OAuth ----
    if (path === '/login/oauth/authorize') {
      if (url.searchParams.get('client_id') !== CLIENT_ID || url.searchParams.get('code_challenge_method') !== 'S256') return send(req, res, 400, { error: 'bad_request' }, state);
      const code = `code-${state.issuedCodes.size + 1}`;
      const redirectUri = url.searchParams.get('redirect_uri')!;
      state.issuedCodes.set(code, { challenge: url.searchParams.get('code_challenge')!, redirectUri });
      const back = new URL(redirectUri);
      back.searchParams.set('code', code);
      back.searchParams.set('state', url.searchParams.get('state') ?? '');
      res.writeHead(302, { location: back.toString() });
      res.end();
      state.requests.at(-1)!.status = 302;
      return;
    }
    if (path === '/login/oauth/access_token' && req.method === 'POST') {
      const p = new URLSearchParams(await readBody(req));
      if (p.get('client_id') !== CLIENT_ID || p.get('client_secret') !== CLIENT_SECRET) return send(req, res, 200, { error: 'incorrect_client_credentials' }, state);
      const issue = () => {
        const n = state.tokens.size + 1;
        const t = `ghu_mocktoken${n}`;
        const r = `ghr_mockrefresh${n}`;
        state.tokens.add(t);
        state.refreshTokens.add(r);
        return { access_token: t, token_type: 'bearer', scope: '', expires_in: state.tokenExpiresIn ?? 28800, refresh_token: r, refresh_token_expires_in: 15897600 };
      };
      if (p.get('grant_type') === 'refresh_token') {
        if (!state.refreshTokens.delete(p.get('refresh_token') ?? '')) return send(req, res, 200, { error: 'bad_refresh_token' }, state);
        return send(req, res, 200, issue(), state);
      }
      const code = state.issuedCodes.get(p.get('code') ?? '');
      if (!code) return send(req, res, 200, { error: 'bad_verification_code' }, state);
      const challenge = createHash('sha256').update(p.get('code_verifier') ?? '').digest('base64url');
      if (challenge !== code.challenge || p.get('redirect_uri') !== code.redirectUri) return send(req, res, 200, { error: 'bad_verification_code', error_description: 'PKCE or redirect mismatch' }, state);
      state.issuedCodes.delete(p.get('code')!);
      return send(req, res, 200, issue(), state);
    }

    // ---- fake Flakeprint backend (AI explanations) ----
    if (path === '/backend/api/v1/explain' && req.method === 'POST') {
      if (auth) return send(req, res, 400, { error: 'the public backend needs no credentials; none should be sent' }, state);
      const body = JSON.parse(await readBody(req)) as { repo: string; facts: { test: { name: string } } };
      return send(req, res, 200, { aiStatus: 'up', model: 'gemini-3.8-flash', servedBy: 'gemini-3.8-flash', disclaimer: 'AI-generated hypotheses. Not a diagnosis.', ai: { summary: `Evidence for ${body.facts.test.name} in ${body.repo}.`, hypotheses: [{ cause: 'Webhook arrives after the 500 ms timeout', supportingEvidence: ['fails on attempt 1 only'], evidenceAgainst: [], likelihood: 'plausible' }], investigationSteps: ['Log webhook arrival time'], confidence: 'low', caveats: ['one commit'] } }, state);
    }

    // ---- fake Flakeprint backend: sync and AI fixes (public, no credentials) ----
    if (req.method === 'POST' && (path === '/backend/api/v1/fix' || /^\/backend\/api\/v1\/repos\/[^/]+\/[^/]+\/sync$/.test(path))) {
      const body = JSON.parse((await readBody(req)) || '{}') as unknown;
      state.writes.push({ method: 'POST', path, body, ...(auth ? { auth } : {}) });
      if (auth) return send(req, res, 400, { error: 'the public backend needs no credentials; none should be sent' }, state);
      if (path.endsWith('/sync')) return send(req, res, 202, { job: 7 }, state);
      return send(req, res, 200, state.fixAnswer, state);
    }

    // ---- api.github.com ----
    const token = auth?.replace(/^Bearer /, '');
    if (!token || !state.tokens.has(token)) return send(req, res, 401, { message: 'Bad credentials' }, state);
    if (path === '/user') return send(req, res, 200, { login: state.login ?? 'octo-dev', id: 42, avatar_url: `${state.baseUrl}/avatar.png`, name: 'Octo Dev' }, state);
    if (path === '/user/installations') {
      const ids = Object.keys(state.installations).map(Number);
      return send(req, res, 200, { total_count: ids.length, installations: ids.map((id) => ({ id, account: { login: id === 1 ? OWNER : 'other' } })) }, state);
    }
    if (path === '/search/issues') return send(req, res, 200, { total_count: state.searchOpenFixPrs, items: [] }, state);
    let m = /^\/user\/installations\/(\d+)\/repositories$/.exec(path);
    if (m) {
      const repos = state.installations[Number(m[1])];
      if (!repos) return send(req, res, 404, { message: 'Not Found' }, state);
      return send(req, res, 200, { total_count: repos.length, repositories: repos.map((r) => repoJson(r, state.baseUrl)) }, state);
    }
    m = /^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/.exec(path);
    if (m) {
      const full = `${m[1]}/${m[2]}`;
      const known = Object.values(state.installations).flat().includes(full) || state.extraReadable.includes(full);
      if (!known) return send(req, res, 404, { message: 'Not Found' }, state);
      const rest = m[3] ?? '';
      const who = state.login ?? 'octo-dev';
      if (rest === '' && req.method === 'GET') return send(req, res, 200, { ...repoJson(full, state.baseUrl), permissions: { admin: false, push: !state.noPush.has(full), pull: true } }, state);
      const failure = state.failures[`${req.method} /repos/${full}${rest}`];
      if (req.method !== 'GET') {
        const body = JSON.parse((await readBody(req)) || '{}') as any;
        state.writes.push({ method: req.method!, path: `/repos/${full}${rest}`, body, ...(auth ? { auth } : {}) });
        if (failure) return send(req, res, failure, { message: 'Resource not accessible by integration' }, state);
        if (req.method === 'POST' && rest === '/actions/workflows/stress.yml/dispatches') {
          if (!state.stressRuns) return send(req, res, 404, { message: 'Not Found' }, state);
          res.writeHead(204);
          res.end();
          state.requests.at(-1)!.status = 204;
          return;
        }
        if (req.method === 'POST' && (rest === `/actions/runs/${RUN_ID}/rerun` || rest === `/actions/runs/${RUN_ID}/rerun-failed-jobs`)) {
          res.writeHead(201, { 'content-type': 'application/json' });
          res.end('{}');
          state.requests.at(-1)!.status = 201;
          return;
        }
        if (req.method === 'POST' && rest === '/labels') {
          if (state.labels.has(body.name)) return send(req, res, 422, { message: 'Validation Failed' }, state);
          state.labels.add(body.name);
          return send(req, res, 201, { name: body.name }, state);
        }
        if (req.method === 'POST' && rest === '/git/refs') {
          const name = String(body.ref).replace(/^refs\/heads\//, '');
          if (state.branches.has(name)) return send(req, res, 422, { message: 'Reference already exists' }, state);
          state.branches.set(name, body.sha);
          return send(req, res, 201, { ref: body.ref, object: { sha: body.sha } }, state);
        }
        if (req.method === 'PUT' && rest.startsWith('/contents/')) {
          const p = decodeURIComponent(rest.slice('/contents/'.length));
          const cur = state.files.get(p);
          // Create (no sha, no file) or update (sha of the current file).
          if (cur === undefined ? body.sha !== undefined : body.sha !== gitBlobSha(Buffer.from(cur))) return send(req, res, 409, { message: 'sha does not match' }, state);
          if (!state.branches.has(body.branch)) return send(req, res, 404, { message: 'Branch not found' }, state);
          const content = Buffer.from(body.content, 'base64').toString('utf8');
          state.commits.push({ branch: body.branch, path: p, content, sha: body.sha, message: body.message });
          return send(req, res, 201, { commit: { sha: 'f00d' } }, state);
        }
        const item = (extra: object) => {
          const number = 100 + state.issues.length;
          const it = { number, title: body.title, body: body.body, state: 'open' as const, user: { login: who }, labels: (body.labels ?? []).map((name: string) => ({ name })), html_url: `${state.baseUrl}/${full}/${'head' in extra ? 'pull' : 'issues'}/${number}`, created_at: new Date().toISOString(), ...extra };
          state.issues.unshift(it);
          return it;
        };
        if (req.method === 'POST' && rest === '/pulls') return send(req, res, 201, item({ head: body.head, base: body.base, draft: body.draft === true, pull_request: { merged_at: null } }), state);
        if (req.method === 'POST' && rest === '/issues') return send(req, res, 201, item({}), state);
        const lb = /^\/issues\/(\d+)\/labels$/.exec(rest);
        if (req.method === 'POST' && lb) {
          const it = state.issues.find((i) => i.number === Number(lb[1]));
          if (!it) return send(req, res, 404, { message: 'Not Found' }, state);
          it.labels.push(...(body.labels as string[]).map((name) => ({ name })));
          return send(req, res, 200, it.labels, state);
        }
        if (req.method === 'DELETE' && rest.startsWith('/git/refs/heads/')) {
          const name = decodeURIComponent(rest.slice('/git/refs/heads/'.length));
          if (!state.branches.delete(name)) return send(req, res, 422, { message: 'Reference does not exist' }, state);
          res.writeHead(204);
          res.end();
          state.requests.at(-1)!.status = 204;
          return;
        }
        return send(req, res, 404, { message: 'Not Found' }, state);
      }
      if (failure) return send(req, res, failure, { message: 'Resource not accessible by integration' }, state);
      if (rest === '/actions/workflows/stress.yml/runs') return state.stressRuns ? send(req, res, 200, { total_count: state.stressRuns.length, workflow_runs: state.stressRuns }, state) : send(req, res, 404, { message: 'Not Found' }, state);
      if (rest === '/issues') {
        const label = url.searchParams.get('labels');
        const perPage = Number(url.searchParams.get('per_page') ?? 30);
        const page = Number(url.searchParams.get('page') ?? 1);
        const all = state.issues.filter((i) => !label || i.labels.some((l) => l.name === label));
        return send(req, res, 200, all.slice((page - 1) * perPage, page * perPage), state);
      }
      if (rest === '/pulls') return send(req, res, 200, state.issues.filter((i: any) => 'head' in i && i.state === (url.searchParams.get('state') ?? 'open')), state);
      if (rest === '/git/ref/heads/main') return send(req, res, 200, { ref: 'refs/heads/main', object: { sha: SHA } }, state);
      if (rest === '/actions/runs') return send(req, res, 200, { total_count: 1, workflow_runs: full === `${OWNER}/shop` ? [runJson(state, state.runAttempt)] : [] }, state);
      if (rest === `/actions/runs/${RUN_ID}`) return send(req, res, 200, runJson(state, state.runAttempt), state);
      let a = new RegExp(`^/actions/runs/${RUN_ID}/attempts/(\\d+)$`).exec(rest);
      if (a) return send(req, res, 200, runJson(state, Number(a[1])), state);
      a = new RegExp(`^/actions/runs/${RUN_ID}/attempts/(\\d+)/jobs$`).exec(rest);
      if (a) {
        const n = Number(a[1]);
        const ph = state.jobs[n] ?? { status: 'queued', conclusion: null, steps: [] };
        const job = {
          id: 7000 + n, run_id: RUN_ID, run_attempt: n, name: 'test', status: ph.status, conclusion: ph.conclusion,
          started_at: ph.status === 'queued' ? null : '2026-11-28T10:00:00Z', completed_at: ph.status === 'completed' ? '2026-11-28T10:01:00Z' : null,
          html_url: `${state.baseUrl}/${full}/actions/runs/${RUN_ID}/job/${7000 + n}`, runner_name: 'GitHub Actions 1',
          steps: ph.steps.map((s, i) => ({ ...s, number: i + 1, started_at: s.status === 'queued' ? null : '2026-11-28T10:00:00Z', completed_at: s.status === 'completed' ? '2026-11-28T10:00:30Z' : null })),
        };
        return send(req, res, 200, { total_count: 1, jobs: [job] }, state);
      }
      if (rest === '/contents') {
        if (full !== `${OWNER}/shop`) return send(req, res, 404, { message: 'This repository is empty.' }, state);
        const names = new Map<string, string>();
        for (const k of state.files.keys()) {
          const [first, ...more] = k.split('/');
          names.set(first!, more.length ? 'dir' : 'file');
        }
        return send(req, res, 200, [...names].map(([name, type]) => ({ name, path: name, type })), state);
      }
      if (rest.startsWith('/contents/')) {
        if (full !== `${OWNER}/shop`) return send(req, res, 404, { message: 'Not Found' }, state);
        const p = decodeURIComponent(rest.slice('/contents/'.length));
        const file = state.files.get(p);
        if (file !== undefined) return send(req, res, 200, { type: 'file', name: p.split('/').pop(), path: p, sha: gitBlobSha(Buffer.from(file)), encoding: 'base64', content: Buffer.from(file).toString('base64') }, state);
        const children = [...state.files.keys()].filter((k) => k.startsWith(p + '/') && !k.slice(p.length + 1).includes('/'));
        if (children.length) return send(req, res, 200, children.map((k) => ({ type: 'file', name: k.split('/').pop(), path: k })), state);
        return send(req, res, 404, { message: 'Not Found' }, state);
      }
      if (rest.startsWith('/git/trees/')) {
        if (!state.dataBranch || full !== `${OWNER}/shop`) return send(req, res, 404, { message: 'Not Found' }, state);
        const tree = [...state.dataBranch].map(([p, buf]) => ({ path: p, type: 'blob', sha: gitBlobSha(buf), mode: '100644' }));
        return send(req, res, 200, { sha: 'tree', truncated: false, tree }, state);
      }
      a = /^\/git\/blobs\/([0-9a-f]{40})$/.exec(rest);
      if (a && state.dataBranch) {
        const hit = [...state.dataBranch.values()].find((b) => gitBlobSha(b) === a![1]);
        if (hit) return send(req, res, 200, { sha: a[1], encoding: 'base64', content: hit.toString('base64') }, state);
      }
      return send(req, res, 404, { message: 'Not Found' }, state);
    }
    return send(req, res, 404, { message: 'Not Found' }, state);
  });

  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  state.baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { state, server, close: () => new Promise((r) => server.close(() => r())) };
}
