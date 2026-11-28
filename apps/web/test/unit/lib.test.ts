import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getConfig } from '@/lib/config';
import { GitHubClient, clearGitHubCaches } from '@/lib/github';
import { authorizeUrl, exchangeCode, newOAuthState, refreshTokens, safeNext, stateMatches } from '@/features/auth/oauth';
import { NotAccessible, accessibleRepos, requireRepo } from '@/features/repos/repos';
import { buildLiveRunView } from '@/features/runs/runview';
import { seal, unseal } from '@/features/auth/seal';
import { readSession, sealSession, tokenState } from '@/features/auth/session';
import type { Session } from '@/features/auth/session';
import { CLIENT_ID, CLIENT_SECRET, OWNER, RUN_ID, addShard, demoShard, startMockGitHub } from '../mock-github';
import type { MockState } from '../mock-github';

const SECRET = 'x'.repeat(48);
let mock: Awaited<ReturnType<typeof startMockGitHub>>;
let state: MockState;
const cfg = () => getConfig({ GITHUB_APP_CLIENT_ID: CLIENT_ID, GITHUB_APP_CLIENT_SECRET: CLIENT_SECRET, GITHUB_APP_SLUG: 'flakeprint-test', SESSION_SECRET: SECRET, GITHUB_WEB_URL: state.baseUrl, GITHUB_API_URL: state.baseUrl });

beforeAll(async () => {
  mock = await startMockGitHub();
  state = mock.state;
});
afterAll(() => mock.close());
beforeEach(() => clearGitHubCaches());

async function login(): Promise<string> {
  const s = newOAuthState('/repos');
  const res = await fetch(authorizeUrl(cfg(), s, 'http://app.test/api/auth/callback'), { redirect: 'manual' });
  const loc = new URL(res.headers.get('location')!);
  expect(stateMatches(s, loc.searchParams.get('state'))).toBe(true);
  const t = await exchangeCode(cfg(), loc.searchParams.get('code')!, s.verifier, 'http://app.test/api/auth/callback');
  return t.accessToken;
}

describe('config', () => {
  it('reports missing variables by name only', () => {
    expect(() => getConfig({})).toThrow(/GITHUB_APP_CLIENT_ID, GITHUB_APP_CLIENT_SECRET, GITHUB_APP_SLUG, SESSION_SECRET/);
    expect(() => getConfig({ GITHUB_APP_CLIENT_ID: 'a', GITHUB_APP_CLIENT_SECRET: 'b', GITHUB_APP_SLUG: 'c', SESSION_SECRET: 'short' })).toThrow(/32 characters/);
  });
});

describe('sealing and sessions', () => {
  it('round-trips and rejects tampering or the wrong purpose/secret', () => {
    const t = seal({ a: 1 }, SECRET, 'session');
    expect(unseal(t, SECRET, 'session')).toEqual({ a: 1 });
    expect(unseal(t, SECRET, 'oauth')).toBeUndefined();
    expect(unseal(t, 'y'.repeat(48), 'session')).toBeUndefined();
    const parts = t.split('.');
    const mid = Math.floor(parts[2]!.length / 2);
    parts[2] = parts[2]!.slice(0, mid) + (parts[2]![mid] === 'A' ? 'B' : 'A') + parts[2]!.slice(mid + 1);
    expect(unseal(parts.join('.'), SECRET, 'session')).toBeUndefined();
    expect(unseal('garbage', SECRET, 'session')).toBeUndefined();
  });

  it('session token states', () => {
    const base: Session = { v: 1, token: { accessToken: 't' }, user: { login: 'u', id: 1, avatarUrl: '' }, createdAt: Date.now() };
    expect(tokenState(base)).toBe('ok');
    expect(tokenState({ ...base, token: { accessToken: 't', expiresAt: Date.now() - 1, refreshToken: 'r' } })).toBe('refresh');
    expect(tokenState({ ...base, token: { accessToken: 't', expiresAt: Date.now() - 1 } })).toBe('expired');
    expect(readSession(sealSession(base, SECRET), SECRET)).toEqual(base);
    expect(readSession(sealSession({ ...base, createdAt: 0 }, SECRET), SECRET)).toBeUndefined();
  });
});

describe('oauth', () => {
  it('safeNext blocks open redirects', () => {
    for (const bad of ['https://evil.com', '//evil.com', '/\\evil.com', 'evil', '/a\r\nSet-Cookie: x=1', null]) expect(safeNext(bad)).toBe('/repos');
    expect(safeNext('/repos/acme/shop?x=1')).toBe('/repos/acme/shop?x=1');
  });

  it('state is single-purpose, constant-time compared and expires', () => {
    const s = newOAuthState('/x');
    expect(stateMatches(s, s.state)).toBe(true);
    expect(stateMatches(s, s.state + 'x')).toBe(false);
    expect(stateMatches(s, null)).toBe(false);
    expect(stateMatches(s, s.state, s.createdAt + 11 * 60 * 1000)).toBe(false);
  });

  it('PKCE: exchange fails with the wrong verifier; refresh rotates tokens', async () => {
    const s = newOAuthState('/repos');
    const res = await fetch(authorizeUrl(cfg(), s, 'http://app.test/cb'), { redirect: 'manual' });
    const code = new URL(res.headers.get('location')!).searchParams.get('code')!;
    await expect(exchangeCode(cfg(), code, 'wrong-verifier', 'http://app.test/cb')).rejects.toThrow(/bad_verification_code/);
    const s2 = newOAuthState('/repos');
    const res2 = await fetch(authorizeUrl(cfg(), s2, 'http://app.test/cb'), { redirect: 'manual' });
    const t = await exchangeCode(cfg(), new URL(res2.headers.get('location')!).searchParams.get('code')!, s2.verifier, 'http://app.test/cb');
    expect(t.refreshToken).toBeDefined();
    expect(t.expiresAt).toBeGreaterThan(Date.now());
    const t2 = await refreshTokens(cfg(), t.refreshToken!);
    expect(t2.accessToken).not.toBe(t.accessToken);
    await expect(refreshTokens(cfg(), t.refreshToken!)).rejects.toThrow(/bad_refresh_token/);
  });
});

describe('repository picker: installation ∩ user', () => {
  it('unions per-installation intersections, de-duplicates, and excludes repos only the token can read', async () => {
    const gh = new GitHubClient(await login(), state.baseUrl);
    const repos = await accessibleRepos(gh);
    expect(repos.map((r) => r.fullName)).toEqual(['acme/api', 'acme/shop', 'other/lib']);
    await expect(requireRepo(gh, OWNER, 'secret')).rejects.toBeInstanceOf(NotAccessible);
    await expect(requireRepo(gh, 'ACME', 'Shop')).resolves.toMatchObject({ fullName: 'acme/shop' });
  });

  it('uses conditional requests (ETag → 304) on repeat calls', async () => {
    const gh = new GitHubClient(await login(), state.baseUrl);
    await accessibleRepos(gh);
    const before = state.requests.length;
    await accessibleRepos(gh);
    const repeat = state.requests.slice(before);
    expect(repeat.length).toBeGreaterThan(0);
    expect(repeat.every((r) => r.status === 304)).toBe(true);
  });
});

describe('live run view', () => {
  it('reflects job/step progress, waits for the report, then shows the analysis with links to both attempts', async () => {
    const gh = new GitHubClient(await login(), state.baseUrl);
    state.dataBranch = undefined;
    state.runAttempt = 1;
    state.runStatus = 'in_progress';
    state.jobs[1] = { status: 'in_progress', conclusion: null, steps: [{ name: 'Set up job', status: 'completed', conclusion: 'success' }, { name: 'Run tests', status: 'in_progress', conclusion: null }] };
    let v = await buildLiveRunView(gh, OWNER, 'shop', String(RUN_ID), undefined, 'flakeprint-data', 50);
    expect(v.live).toBe(true);
    expect(v.jobs[0]!.steps!.map((s) => s.status)).toEqual(['completed', 'in_progress']);
    expect(v.flakeprint.status).toBe('no-branch');

    // Attempt 1 finishes and records; user re-runs; attempt 2 records.
    addShard(state, demoShard(1, state.baseUrl));
    state.runAttempt = 2;
    state.runStatus = 'completed';
    state.runConclusion = 'failure';
    state.jobs[2] = { status: 'completed', conclusion: 'failure', steps: [{ name: 'Run tests', status: 'completed', conclusion: 'failure' }, { name: 'Flakeprint', status: 'completed', conclusion: 'failure' }] };
    v = await buildLiveRunView(gh, OWNER, 'shop', String(RUN_ID), undefined, 'flakeprint-data', 50);
    expect(v.attempt).toBe(2);
    expect(v.flakeprint.status).toBe('waiting');

    addShard(state, demoShard(2, state.baseUrl));
    v = await buildLiveRunView(gh, OWNER, 'shop', String(RUN_ID), undefined, 'flakeprint-data', 50);
    expect(v.live).toBe(false);
    expect(v.flakeprint.status).toBe('ready');
    const r = v.flakeprint.report!;
    expect(r.counts).toMatchObject({ 'confirmed-flaky': 1, broken: 1, healthy: 1, executions: 2 });
    const flaky = r.findings.find((f) => f.state === 'confirmed-flaky')!;
    expect(flaky.evidence.map((e) => e.links.attempt)).toEqual([1, 2].map((n) => `${state.baseUrl}/${OWNER}/shop/actions/runs/${RUN_ID}/attempts/${n}`));
    expect(v.flakeprint.recordedAttempts.map((a) => a.runAttempt)).toEqual([1, 2]);

    // Viewing attempt 1 shows only what was known then.
    v = await buildLiveRunView(gh, OWNER, 'shop', String(RUN_ID), 1, 'flakeprint-data', 50);
    expect(v.attempt).toBe(1);
    expect(v.flakeprint.report!.counts['new-failure']).toBe(2);
  });
});
