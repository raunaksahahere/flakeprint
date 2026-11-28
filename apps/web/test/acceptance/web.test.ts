/**
 * Acceptance: the production build (`next build` + `next start`) against a fake GitHub.
 * Covers sign-in (state + PKCE), the installation ∩ user repository picker, access control,
 * the live run page API (real job/step progress → report), token refresh and sign-out.
 */
import { execFileSync, spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLIENT_ID, CLIENT_SECRET, OWNER, RUN_ID, addShard, demoShard, startMockGitHub } from '../mock-github';
import type { MockState } from '../mock-github';

const WEB = resolve(import.meta.dirname, '../..');
let mock: Awaited<ReturnType<typeof startMockGitHub>>;
let state: MockState;
let app: ChildProcess;
let base = '';

async function freePort(): Promise<number> {
  return new Promise((r) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => r(p));
    });
  });
}

class Jar {
  cookies = new Map<string, string>();
  header() {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
  }
  take(res: Response) {
    for (const c of res.headers.getSetCookie()) {
      const [pair, ...attrs] = c.split(';');
      const i = pair!.indexOf('=');
      const name = pair!.slice(0, i).trim();
      const value = pair!.slice(i + 1).trim();
      const expired = attrs.some((a) => /max-age=0/i.test(a) || /expires=Thu, 01 Jan 1970/i.test(a));
      if (expired || value === '') this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }
}

async function get(jar: Jar, url: string, init: RequestInit = {}) {
  const res = await fetch(url.startsWith('http') ? url : base + url, { redirect: 'manual', ...init, headers: { cookie: jar.header(), ...(init.headers ?? {}) } });
  jar.take(res);
  return res;
}

async function signIn(next = '/repos'): Promise<Jar> {
  const jar = new Jar();
  const login = await get(jar, `/api/auth/login?next=${encodeURIComponent(next)}`);
  expect(login.status).toBe(307);
  expect(jar.cookies.has('fp_oauth')).toBe(true);
  const gh = await fetch(login.headers.get('location')!, { redirect: 'manual' });
  expect(gh.status).toBe(302);
  const cb = await get(jar, gh.headers.get('location')!);
  expect(cb.status, await cb.clone().text()).toBe(307);
  expect(cb.headers.get('location')).toBe(base + next);
  expect(jar.cookies.has('fp_session')).toBe(true);
  expect(jar.cookies.has('fp_oauth')).toBe(false);
  return jar;
}

beforeAll(async () => {
  mock = await startMockGitHub();
  state = mock.state;
  execFileSync('pnpm', ['exec', 'next', 'build'], { cwd: WEB, stdio: 'ignore' });
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  app = spawn('pnpm', ['exec', 'next', 'start', '-p', String(port), '-H', '127.0.0.1'], {
    cwd: WEB,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      APP_URL: base,
      GITHUB_APP_CLIENT_ID: CLIENT_ID,
      GITHUB_APP_CLIENT_SECRET: CLIENT_SECRET,
      GITHUB_APP_SLUG: 'flakeprint-test',
      SESSION_SECRET: 'acceptance-session-secret-0123456789abcdef',
      GITHUB_WEB_URL: state.baseUrl,
      GITHUB_API_URL: state.baseUrl,
      FLAKEPRINT_BACKEND_URL: `${state.baseUrl}/backend`,
    },
    stdio: 'ignore',
    detached: true, // own process group, so teardown also stops the next-server child
  });
  for (let i = 0; i < 100; i++) {
    try {
      await fetch(base + '/', { redirect: 'manual' });
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  throw new Error('next start did not come up');
});

afterAll(async () => {
  if (app?.pid) {
    try {
      process.kill(-app.pid, 'SIGTERM');
    } catch {
      // already gone
    }
  }
  await mock?.close();
});

describe('sign-in and access control', () => {
  it('signed-out users are sent to the landing page; landing offers GitHub sign-in', async () => {
    const jar = new Jar();
    const r = await get(jar, '/repos');
    expect(r.status).toBe(307);
    expect(r.headers.get('location')).toMatch(/\/\?next=%2Frepos$/);
    const home = await get(jar, '/');
    const html = await home.text();
    expect(html).toContain('Sign in with GitHub');
    expect(home.headers.get('x-frame-options')).toBe('DENY');
    const live = await get(jar, `/api/repos/${OWNER}/shop/runs/${RUN_ID}/live`);
    expect(live.status).toBe(401);
  });

  it('completes OAuth with state + PKCE and lands on the requested page', async () => {
    await signIn('/repos/acme/shop');
  });

  it('rejects a callback with a forged state', async () => {
    const jar = new Jar();
    const login = await get(jar, '/api/auth/login');
    const gh = await fetch(login.headers.get('location')!, { redirect: 'manual' });
    const forged = new URL(gh.headers.get('location')!);
    forged.searchParams.set('state', 'forged');
    const cb = await get(jar, forged.toString());
    expect(cb.headers.get('location')).toContain('/?error=');
    expect(jar.cookies.has('fp_session')).toBe(false);
  });

  it('a tampered session cookie counts as signed out', async () => {
    const jar = await signIn();
    // Flip a character in the middle of the ciphertext. (The last base64url character of the tag
    // only carries padding bits, so changing it may decode to identical bytes.)
    const [v, iv, body, tag] = jar.cookies.get('fp_session')!.split('.');
    const i = Math.floor(body!.length / 2);
    const flipped = body!.slice(0, i) + (body![i] === 'A' ? 'B' : 'A') + body!.slice(i + 1);
    jar.cookies.set('fp_session', [v, iv, flipped, tag].join('.'));
    const r = await get(jar, '/repos');
    expect(r.status).toBe(307);
  });

  it('repository picker shows only installation ∩ user repos; others are 404', async () => {
    const jar = await signIn();
    const html = await (await get(jar, '/repos')).text();
    for (const r of ['acme/shop', 'acme/api', 'other/lib']) expect(html).toContain(r);
    expect(html).not.toContain('acme/secret');
    expect(html).toContain('octo-dev');
    expect((await get(jar, '/repos/acme/secret')).status).toBe(404);
    expect((await get(jar, `/api/repos/acme/secret/runs/${RUN_ID}/live`)).status).toBe(404);
    expect((await get(jar, `/api/repos/acme/shop/runs/not-a-number/live`)).status).toBe(400);
  });

  it('sign-out requires same origin and clears the session', async () => {
    const jar = await signIn();
    expect((await get(jar, '/api/auth/logout', { method: 'POST', headers: { origin: 'https://evil.example' } })).status).toBe(403);
    const out = await get(jar, '/api/auth/logout', { method: 'POST', headers: { origin: base } });
    expect(out.status).toBe(303);
    expect(jar.cookies.has('fp_session')).toBe(false);
  });
});

describe('live run page', () => {
  it('shows real job/step progress, waits for the report, then shows inputs, counts, fingerprints and links to both attempts', async () => {
    state.dataBranch = undefined;
    state.runAttempt = 1;
    state.runStatus = 'in_progress';
    state.runConclusion = null;
    state.jobs = { 1: { status: 'in_progress', conclusion: null, steps: [{ name: 'Set up job', status: 'completed', conclusion: 'success' }, { name: 'Run tests', status: 'in_progress', conclusion: null }, { name: 'Flakeprint', status: 'queued', conclusion: null }] } };
    const jar = await signIn();

    const repoHtml = await (await get(jar, '/repos/acme/shop/runs')).text();
    expect(repoHtml).toContain(`/repos/acme/shop/runs/${RUN_ID}`);
    const page = await get(jar, `/repos/acme/shop/runs/${RUN_ID}`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('Loading run');

    const live = async (q = '') => {
      const r = await get(jar, `/api/repos/acme/shop/runs/${RUN_ID}/live${q}`);
      expect(r.status).toBe(200);
      return r.json();
    };

    let v = await live();
    expect(v.live).toBe(true);
    expect(v.run.status).toBe('in_progress');
    expect(v.jobs[0].steps.map((s: { name: string; status: string }) => `${s.name}:${s.status}`)).toEqual(['Set up job:completed', 'Run tests:in_progress', 'Flakeprint:queued']);
    expect(v.flakeprint.status).toBe('no-branch');

    state.jobs[1] = { status: 'in_progress', conclusion: null, steps: [{ name: 'Set up job', status: 'completed', conclusion: 'success' }, { name: 'Run tests', status: 'completed', conclusion: 'failure' }, { name: 'Flakeprint', status: 'in_progress', conclusion: null }] };
    v = await live();
    expect(v.jobs[0].steps[1].conclusion).toBe('failure');
    expect(v.jobs[0].steps[2].status).toBe('in_progress');

    addShard(state, demoShard(1, state.baseUrl));
    state.runStatus = 'completed';
    state.runConclusion = 'failure';
    state.jobs[1] = { status: 'completed', conclusion: 'failure', steps: [{ name: 'Run tests', status: 'completed', conclusion: 'failure' }, { name: 'Flakeprint', status: 'completed', conclusion: 'failure' }] };
    v = await live();
    expect(v.flakeprint.status).toBe('ready');
    expect(v.flakeprint.report.counts['new-failure']).toBe(2);

    // Re-run → attempt 2 in progress, then its report arrives.
    state.runAttempt = 2;
    state.runStatus = 'in_progress';
    state.runConclusion = null;
    state.jobs[2] = { status: 'in_progress', conclusion: null, steps: [{ name: 'Run tests', status: 'in_progress', conclusion: null }] };
    v = await live();
    expect(v.attempt).toBe(2);
    expect(v.latestAttempt).toBe(2);
    expect(v.flakeprint.status).toBe('waiting');

    addShard(state, demoShard(2, state.baseUrl));
    state.runStatus = 'completed';
    state.runConclusion = 'failure';
    state.jobs[2] = { status: 'completed', conclusion: 'failure', steps: [{ name: 'Run tests', status: 'completed', conclusion: 'failure' }, { name: 'Flakeprint', status: 'completed', conclusion: 'failure' }] };
    v = await live();
    expect(v.live).toBe(false);
    const r = v.flakeprint.report;
    expect(r.counts).toMatchObject({ 'confirmed-flaky': 1, broken: 1, healthy: 1, executions: 2 });
    expect(v.flakeprint.recordedAttempts.map((a: { runAttempt: number; reports: string[] }) => [a.runAttempt, a.reports])).toEqual([[1, ['reports/junit-demo.xml']], [2, ['reports/junit-demo.xml']]]);
    const flaky = r.findings.find((f: { state: string }) => f.state === 'confirmed-flaky');
    expect(flaky.pattern).toBe('FAIL→PASS');
    expect(flaky.evidence.map((e: { links: { attempt: string; job: string } }) => [e.links.attempt, e.links.job])).toEqual([
      [`${state.baseUrl}/acme/shop/actions/runs/${RUN_ID}/attempts/1`, `${state.baseUrl}/acme/shop/actions/runs/${RUN_ID}/job/7001`],
      [`${state.baseUrl}/acme/shop/actions/runs/${RUN_ID}/attempts/2`, `${state.baseUrl}/acme/shop/actions/runs/${RUN_ID}/job/7002`],
    ]);
    const broken = r.findings.find((f: { state: string }) => f.state === 'broken');
    expect(broken.name).toContain('demo control');
    expect(r.clusters.length).toBeGreaterThanOrEqual(2);
    expect(r.clusters.every((c: { fingerprint: string }) => /^fp_[0-9a-f]{12}$/.test(c.fingerprint))).toBe(true);

    const a1 = await live('?attempt=1');
    expect(a1.attempt).toBe(1);
    expect(a1.flakeprint.report.counts['confirmed-flaky']).toBe(0);
  });
});

describe('token refresh', () => {
  it('pages redirect through /api/auth/refresh; the live API refreshes inline and rotates the cookie', async () => {
    state.tokenExpiresIn = 30; // within the 60 s refresh margin
    try {
      const jar = await signIn();
      const before = jar.cookies.get('fp_session');
      const page = await get(jar, '/repos');
      expect(page.status).toBe(307);
      expect(page.headers.get('location')).toBe('/api/auth/refresh?next=%2Frepos');
      const refresh = await get(jar, '/api/auth/refresh?next=%2Frepos');
      expect(refresh.headers.get('location')).toBe(`${base}/repos`);
      expect(jar.cookies.get('fp_session')).not.toBe(before);

      const apiBefore = jar.cookies.get('fp_session');
      const api = await get(jar, `/api/repos/acme/shop/runs/${RUN_ID}/live`);
      expect(api.status).toBe(200);
      expect(jar.cookies.get('fp_session')).not.toBe(apiBefore);
    } finally {
      delete state.tokenExpiresIn;
    }
  });
});

describe('dashboard v2', () => {
  it('overview, test lists, per-test page, compare, analytics, setup, export and health', async () => {
    // History: the live-run test left attempts 1 and 2 of run 9001 (flaky + broken + healthy).
    expect(state.dataBranch?.size).toBe(2);
    const jar = await signIn();
    const page = async (p: string) => {
      const r = await get(jar, p);
      expect(r.status, p).toBe(200);
      return (await r.text()).replace(/<!-- -->/g, '');
    };

    const overview = await page('/repos/acme/shop');
    expect(overview).toContain('Top time-wasting tests');
    expect(overview).toMatch(/Tracked.*Healthy.*Flaky.*Broken/s);
    expect(overview).toContain('Export CSV');

    const flaky = await page('/repos/acme/shop/tests?state=flaky');
    expect(flaky).toContain('demo flaky: payment webhook arrives before timeout');
    expect(flaky).toContain('@acme/qa'); // CODEOWNERS for test/

    const csv = await get(jar, '/api/repos/acme/shop/export?format=csv');
    expect(csv.headers.get('content-type')).toContain('text/csv');
    const rows = (await csv.text()).trim().split('\n');
    expect(rows[0]).toContain('testId,idHash,name');
    expect(rows).toHaveLength(4);
    const flakyRow = rows.find((r) => r.includes('demo flaky'))!;
    const idHash = flakyRow.split(',')[1]!;

    const json = await (await get(jar, '/api/repos/acme/shop/export?format=json')).json();
    expect(json.tests.find((t: { idHash: string; health: string }) => t.idHash === idHash).health).toBe('flaky');

    const pdf = await get(jar, '/api/repos/acme/shop/export?format=pdf');
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get('content-type')).toBe('application/pdf');
    expect(pdf.headers.get('content-disposition')).toMatch(/^attachment; filename="flakeprint-acme-shop-\d{4}-\d{2}-\d{2}\.pdf"$/);
    const pdfBytes = Buffer.from(await pdf.arrayBuffer());
    expect(pdfBytes.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4');
    expect(pdfBytes.subarray(-6).toString('latin1')).toBe('%%EOF\n');
    expect(pdfBytes.toString('latin1')).toContain('/Title (Flakeprint report: acme/shop)');
    expect(await page('/repos/acme/shop')).toContain('format=pdf');

    const testPage = await page(`/repos/acme/shop/tests/${idHash}`);
    expect(testPage).toContain('Reviewer assistant');
    expect(testPage).toContain('Run timeline');
    expect(testPage).toContain('Environment history');
    const cmp = /href="([^"]*\/compare\?[^"]+)"/.exec(testPage)![1]!.replace(/&amp;/g, '&');
    const compare = await page(cmp);
    expect(compare).toContain('Failed attempt');
    expect(compare).toContain('Passed attempt');
    expect(compare).toContain('webhook not received');

    const explain = await page(`/repos/acme/shop/tests/${idHash}/explain`);
    expect(explain).toContain('Observed facts');
    expect(explain).toContain('Generate explanation');
    const asked = await page(`/repos/acme/shop/tests/${idHash}/explain?ask=1`);
    expect(asked).toContain('AI-generated, not a diagnosis.');
    expect(asked).toContain('Webhook arrives after the 500 ms timeout');
    expect(asked).toContain('Evidence for demo flaky: payment webhook arrives before timeout in acme/shop.');

    const analytics = await page('/repos/acme/shop/analytics?period=day&split=2026-11-28');
    expect(analytics).toContain('Flaky failures per day');
    expect(analytics).toContain('Flake debt');
    expect(analytics).toContain('@acme/qa');

    const setup = await page('/repos/acme/shop/setup');
    expect(setup).toContain('.github/workflows/ci.yml');
    expect(setup).toContain('raunaksahahere/flakeprint@v0');
    expect(setup).toContain('steps.tests.outcome');

    for (const p of ['/repos/acme/secret/tests', '/repos/acme/secret/analytics', '/repos/acme/shop/tests/does-not-exist']) expect((await get(jar, p)).status, p).toBe(404);
    expect((await get(jar, '/api/repos/acme/secret/export')).status).toBe(404);
    expect((await get(new Jar(), '/api/repos/acme/shop/export')).status).toBe(401);
    expect((await get(new Jar(), '/api/repos/acme/shop/export?format=pdf')).status).toBe(401);
    expect((await get(jar, '/api/repos/acme/secret/export?format=pdf')).status).toBe(404);

    const health = await (await get(new Jar(), '/api/health')).json();
    expect(health.status).toBe('ok');
    expect(health.github.requests).toBeGreaterThan(0);
  });
});
