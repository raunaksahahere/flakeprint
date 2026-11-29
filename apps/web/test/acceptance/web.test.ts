/**
 * Acceptance: the production build (`next build` + `next start`) against a fake GitHub.
 * Covers sign-in (state + PKCE), the installation ∩ user repository picker, access control,
 * the live run page API (real job/step progress → report), token refresh, sign-out and the
 * repo actions (sync, stress dispatch, propose fix) with their logs.
 */
import { execFileSync, spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLIENT_ID, CLIENT_SECRET, OWNER, RUN_ID, SHA, addShard, demoShard, startMockGitHub } from '../mock-github';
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
    expect(html).toContain('/api/auth/login?next=');
    expect(html).not.toContain('type="password"'); // GitHub OAuth only, no local credentials
    expect(home.headers.get('x-frame-options')).toBe('DENY');
    // Action inputs are documentation: readable without signing in.
    const inputs = await (await get(jar, '/inputs')).text();
    expect(inputs).toContain('test-outcome');
    expect(inputs).toContain('Sign in with GitHub');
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
    // Same-commit flake cards and commit findings come from the recorded history, not sample data.
    expect(overview).toContain('Same-Commit Flakes');
    expect(overview).toContain('Commit Findings');
    expect(overview).toContain('demo flaky: payment webhook arrives before timeout');
    expect(overview).toContain('Live Stress &amp; Check Logs');

    // Projects home: real repositories with their recorded state.
    const home = await page('/repos');
    expect(home).toContain('Projects Home');
    expect(home).toContain('Latest Cross-Project Findings');
    expect(home).toContain('No flakeprint-data branch yet');
    expect(home).toContain('project-card lime');
    expect(home).toContain('Unadded Projects');
    expect(home).toContain('project-card unadded');
    expect(home).not.toContain('Open setup');
    expect(home).toContain('Setup Flakeprint →');
    expect(home.indexOf('Tested Projects')).toBeLessThan(home.indexOf('Unadded Projects'));

    const prevInst = [...state.installations[1]!];
    state.installations[1] = [...prevInst, 'acme/u1', 'acme/u2', 'acme/u3', 'acme/u4', 'acme/u5'];
    try {
      const cappedHome = await page('/repos');
      expect(cappedHome).toContain('recent 4 of 7');
      expect(cappedHome).toContain('More projects (3 more)');
      expect(cappedHome.match(/class="project-card unadded"/g)).toHaveLength(4);
    } finally {
      state.installations[1] = prevInst;
    }

    // Live log API: workflow runs + recorded attempts; same access rules as every repo route.
    const logs = await get(jar, '/api/repos/acme/shop/logs');
    expect(logs.status).toBe(200);
    const lv = (await logs.json()) as { live: boolean; rows: Array<{ kind: string; status: string; msg: string }> };
    expect(lv.rows.some((r) => r.kind === 'RUN' && r.msg.startsWith('ci #12'))).toBe(true);
    expect(lv.rows.some((r) => r.kind === 'CHECK' && r.status === 'FLAKY')).toBe(true);
    expect((await get(jar, '/api/repos/acme/secret/logs')).status).toBe(404);
    expect((await get(new Jar(), '/api/repos/acme/shop/logs')).status).toBe(401);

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

/** Submits a rendered Server Action form the way a browser without JS does (multipart POST to the page). */
async function submit(jar: Jar, html: string, pagePath: string, button: string, values: Record<string, string> = {}, origin = base) {
  const form = [...html.matchAll(/<form[^>]*>([\s\S]*?)<\/form>/g)].map((m) => m[1]!).find((f) => f.includes(`aria-label="${button}"`));
  expect(form, button).toBeDefined();
  const decode = (v: string) => v.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const fd = new FormData();
  for (const [, attrs] of form!.matchAll(/<input([^>]*)>/g)) {
    const a = Object.fromEntries([...attrs!.matchAll(/([\w$:-]+)(?:="([^"]*)")?/g)].map((x) => [x[1]!, decode(x[2] ?? '')]));
    if (a.name) fd.set(a.name, a.value ?? '');
  }
  for (const [k, v] of Object.entries(values)) fd.set(k, v);
  const r = await get(jar, pagePath, { method: 'POST', body: fd, headers: { origin } });
  return { status: r.status, html: (await r.text()).replace(/<!-- -->/g, '') };
}

describe('repo actions (user token, write access only)', () => {
  const RUNS = '/repos/acme/shop/runs';
  const FILE = "it('payment webhook arrives before timeout', async () => {\n  const TIMEOUT_MS = 500;\n  await waitForWebhook(TIMEOUT_MS);\n});\n";
  let idHash = '';
  let testPath = '';
  const name = 'demo flaky: payment webhook arrives before timeout';
  const fixButton = `Propose fix for ${name}`;
  const page = async (jar: Jar, p: string) => {
    const r = await get(jar, p);
    expect(r.status, p).toBe(200);
    return (await r.text()).replace(/<!-- -->/g, '');
  };
  const githubWrites = () => state.writes.filter((w) => w.path.startsWith('/repos/'));

  beforeAll(async () => {
    const jar = await signIn();
    const json = await (await get(jar, '/api/repos/acme/shop/export?format=json')).json();
    idHash = json.tests.find((t: { health: string }) => t.health === 'flaky').idHash;
    testPath = `/repos/acme/shop/tests/${idHash}`;
    state.files.set('test/demo.test.js', FILE);
    state.stressRuns = [{ id: 555, html_url: `${state.baseUrl}/acme/shop/actions/runs/555`, status: 'completed', conclusion: 'success', head_branch: 'main', created_at: '2026-11-28T11:00:00Z', triggering_actor: { login: 'octo-dev' } }];
  });

  it('without push permission: no buttons, a note, and replayed actions are refused server-side', async () => {
    const jar = await signIn();
    const runsHtml = await page(jar, RUNS);
    const testHtml = await page(jar, testPath);
    expect(runsHtml).toContain('aria-label="Run stress on acme/shop"');
    expect(testHtml).toContain(`aria-label="${fixButton}"`);
    state.noPush.add('acme/shop');
    try {
      const before = state.writes.length;
      for (const html of [await page(jar, RUNS), await page(jar, testPath)]) {
        expect(html).toContain('You need write access to acme/shop to run actions.');
        expect(html).not.toMatch(/aria-label="(Sync|Run stress on|Propose fix for) /);
      }
      for (const [p, html, button] of [[RUNS, runsHtml, 'Run stress on acme/shop'], [RUNS, runsHtml, 'Sync acme/shop'], [testPath, testHtml, fixButton]] as const) {
        // The page re-renders without the form, so the refusal is in the action's form state.
        expect((await submit(jar, html, p, button)).html).toContain('{"ok":false,"message":"You need write access to acme/shop to run actions."}');
      }
      expect(state.writes.length).toBe(before);
    } finally {
      state.noPush.delete('acme/shop');
    }
  });

  it('sync calls the backend; stress dispatches with the user token after validating inputs; same origin only', async () => {
    const jar = await signIn();
    const html = await page(jar, RUNS);

    const sync = await submit(jar, html, RUNS, 'Sync acme/shop');
    expect(sync.html).toContain('Sync queued for acme/shop (job 7)');
    const call = state.writes.at(-1)!;
    expect([call.path, call.auth]).toEqual(['/backend/api/v1/repos/acme/shop/sync', undefined]);

    const before = state.writes.length;
    expect((await submit(jar, html, RUNS, 'Run stress on acme/shop', { runs: '11' })).html).toContain('Runs must be a whole number from 1 to 10.');
    expect((await submit(jar, html, RUNS, 'Run stress on acme/shop', { ref: '../main' })).html).toContain('Invalid ref');
    expect((await submit(jar, html, RUNS, 'Run stress on acme/shop', {}, 'https://evil.example')).status).toBeGreaterThanOrEqual(400);
    expect(state.writes.length).toBe(before);

    const ok = await submit(jar, html, RUNS, 'Run stress on acme/shop', { runs: '3', ref: 'main' });
    expect(ok.html).toContain('Dispatched stress.yml on main with 3 run(s).');
    expect(ok.html).toContain(`href="${state.baseUrl}/acme/shop/actions/workflows/stress.yml"`);
    const d = state.writes.at(-1)!;
    expect([d.method, d.path, d.body]).toEqual(['POST', '/repos/acme/shop/actions/workflows/stress.yml/dispatches', { ref: 'main', inputs: { runs: '3' } }]);
    expect(d.auth).toMatch(/^Bearer ghu_mocktoken/);
  });

  it('re-run tests on the same commit: failed or all jobs, with the user token; write access and a finished run required', async () => {
    const OVERVIEW = '/repos/acme/shop';
    const RUN = `/repos/acme/shop/runs/${RUN_ID}`;
    const FAILED = `Re-run failed jobs of run ${RUN_ID}`;
    const ALL = `Re-run all jobs of run ${RUN_ID}`;
    const saved = { status: state.runStatus, conclusion: state.runConclusion };
    state.runStatus = 'completed';
    state.runConclusion = 'failure';
    try {
      const jar = await signIn();
      const overview = await page(jar, OVERVIEW);
      expect(overview).toContain('Re-run tests');
      expect(overview).toContain(`aria-label="${FAILED}"`);
      const runHtml = await page(jar, RUN);
      expect(runHtml).toContain('Re-run tests on the same commit');
      expect(runHtml).toContain(`aria-label="${ALL}"`);

      const before = state.writes.length;
      expect((await submit(jar, overview, OVERVIEW, FAILED, { runId: 'x1' })).html).toContain('Invalid workflow run.');
      expect((await submit(jar, overview, OVERVIEW, FAILED, { mode: 'everything' })).html).toContain('Choose failed jobs or all jobs.');
      expect((await submit(jar, overview, OVERVIEW, FAILED, {}, 'https://evil.example')).status).toBeGreaterThanOrEqual(400);
      expect(state.writes.length).toBe(before);

      const failed = await submit(jar, overview, OVERVIEW, FAILED);
      expect(failed.html).toContain(`Re-run started: ci #12 attempt ${state.runAttempt + 1} on the same commit`);
      let w = state.writes.at(-1)!;
      expect([w.method, w.path]).toEqual(['POST', `/repos/acme/shop/actions/runs/${RUN_ID}/rerun-failed-jobs`]);
      expect(w.auth).toMatch(/^Bearer ghu_mocktoken/);

      const all = await submit(jar, runHtml, RUN, ALL);
      expect(all.html).toContain('all jobs');
      w = state.writes.at(-1)!;
      expect(w.path).toBe(`/repos/acme/shop/actions/runs/${RUN_ID}/rerun`);

      // A successful run has nothing failed to re-run; only "all jobs" is offered.
      state.runConclusion = 'success';
      const green = await page(jar, OVERVIEW);
      expect(green).not.toContain(`aria-label="${FAILED}"`);
      expect((await submit(jar, overview, OVERVIEW, FAILED)).html).toContain('has no failed jobs');

      // Still running: no buttons, and a replayed form is refused.
      state.runStatus = 'in_progress';
      state.runConclusion = null;
      expect(await page(jar, RUN)).toContain('Re-running becomes available when it finishes');
      expect((await submit(jar, runHtml, RUN, ALL)).html).toContain('is still in_progress');

      // Without push permission nothing is written.
      state.runStatus = 'completed';
      state.runConclusion = 'failure';
      state.noPush.add('acme/shop');
      const n = state.writes.length;
      expect(await page(jar, OVERVIEW)).not.toContain(`aria-label="${FAILED}"`);
      expect((await submit(jar, overview, OVERVIEW, FAILED)).html).toContain('You need write access to acme/shop to run actions.');
      expect(state.writes.length).toBe(n);
    } finally {
      state.noPush.delete('acme/shop');
      state.runStatus = saved.status;
      state.runConclusion = saved.conclusion;
    }
  });

  it('Setup Flakeprint: opens a PR that adds the step to the workflow, with the user token; refuses duplicates and repos already set up', async () => {
    const SETUP = '/repos/acme/shop/setup';
    const BUTTON = 'Setup Flakeprint on acme/shop';
    const CI = '.github/workflows/ci.yml';
    const original = state.files.get(CI)!;
    const issues = state.issues;
    state.issues = [];
    try {
      const jar = await signIn();
      const html = await page(jar, SETUP);
      expect(html).toContain(`aria-label="${BUTTON}"`);
      expect(html).toContain('edits <code>.github/workflows/ci.yml</code>');
      expect(html).toContain('Or set it up by hand');

      // A repository with no workflow files explains why instead of offering the button.
      const api = await page(jar, '/repos/acme/api');
      expect(api).toContain('Automatic setup is not possible: there are no workflow files yet, and Flakeprint could not tell how this repository runs its tests');
      expect(api).toContain('Copy the YAML yourself');
      expect(api).not.toContain('aria-label="Setup Flakeprint on');

      expect((await submit(jar, html, SETUP, BUTTON, {}, 'https://evil.example')).status).toBeGreaterThanOrEqual(400);

      // Every entry point runs the setup itself: the Overview top bar is the button, not a link to the guide.
      const overview = await page(jar, '/repos/acme/shop');
      expect(overview).toContain(`aria-label="${BUTTON}"`);
      expect(overview).not.toContain('Quickstart YAML');
      expect(overview).toContain('Setup Flakeprint</span>');

      const before = state.writes.length;
      const r = await submit(jar, html, SETUP, BUTTON);
      expect(r.html).toMatch(/"ok":true,"message":"Opened pull request #\d+: added the Flakeprint step after the test step of job `test`/);
      const w = state.writes.slice(before);
      expect(w.map((x) => `${x.method} ${x.path}`)).toEqual(['POST /repos/acme/shop/git/refs', 'PUT /repos/acme/shop/contents/.github/workflows/ci.yml', 'POST /repos/acme/shop/pulls']);
      expect(w.every((x) => /^Bearer ghu_mocktoken/.test(x.auth ?? ''))).toBe(true);
      expect(w[0]!.body).toEqual({ ref: 'refs/heads/flakeprint/setup', sha: SHA });
      const edited = Buffer.from(w[1]!.body.content, 'base64').toString('utf8');
      expect(w[1]!.body.branch).toBe('flakeprint/setup');
      expect(edited).toContain('uses: raunaksahahere/flakeprint@v0');
      expect(edited).toContain('test-outcome: ${{ steps.tests.outcome }}');
      expect(edited).toContain('contents: write');
      expect(edited.startsWith(original.split('jobs:')[0]!)).toBe(true);
      expect(w[2]!.body).toMatchObject({ head: 'flakeprint/setup', base: 'main', title: 'Add Flakeprint to .github/workflows/ci.yml' });
      expect(w[2]!.body.draft).toBeUndefined();
      expect(w[2]!.body.body).toContain('<!-- flakeprint-setup -->');

      // The open PR replaces the button (setup page and the Overview top bar), and a replayed form is refused.
      expect(await page(jar, SETUP)).toContain('A setup pull request is open');
      const withPr = await page(jar, '/repos/acme/shop');
      expect(withPr).toMatch(/<span>Setup PR #\d+<\/span>/);
      expect(withPr).not.toContain(`aria-label="${BUTTON}"`);
      const n = state.writes.length;
      expect((await submit(jar, html, SETUP, BUTTON)).html).toContain('A setup pull request is already open');
      expect(state.writes.length).toBe(n);
      state.issues = [];

      // The Overview top-bar button opens the PR too.
      const fromTop = await submit(jar, overview, '/repos/acme/shop', BUTTON);
      expect(fromTop.html).toMatch(/"ok":true,"message":"Opened pull request #\d+/);
      expect(state.writes.at(-1)!.path).toBe('/repos/acme/shop/pulls');
      state.issues = [];
      for (const b of [...state.branches.keys()]) if (b.startsWith('flakeprint/setup')) state.branches.delete(b);
      state.branches.set('flakeprint/setup', SHA);

      // Without the Workflows permission: a clear message and the empty branch is removed.
      state.failures[`PUT /repos/acme/shop/contents/${CI}`] = 403;
      const denied = await submit(jar, html, SETUP, BUTTON);
      expect(denied.html).toContain('needs Workflows: Read &amp; write');
      const del = state.writes.at(-1)!;
      expect(del.method).toBe('DELETE');
      expect(del.path).toMatch(/^\/repos\/acme\/shop\/git\/refs\/heads\/flakeprint\/setup-[a-z0-9]+$/);
      expect([...state.branches.keys()].filter((b) => b.startsWith('flakeprint/setup'))).toEqual(['flakeprint/setup']);
      delete state.failures[`PUT /repos/acme/shop/contents/${CI}`];

      // No push access: no button, replay refused, nothing written.
      state.noPush.add('acme/shop');
      const m = state.writes.length;
      expect(await page(jar, SETUP)).not.toContain(`aria-label="${BUTTON}"`);
      expect((await submit(jar, html, SETUP, BUTTON)).html).toContain('You need write access to acme/shop to run actions.');
      expect(state.writes.length).toBe(m);
      state.noPush.delete('acme/shop');

      // Already set up.
      state.files.set(CI, `${original}      - uses: raunaksahahere/flakeprint@v0\n`);
      expect(await page(jar, SETUP)).toContain('Flakeprint is already set up: <code>.github/workflows/ci.yml</code> uses it.');
      expect(await page(jar, '/repos/acme/shop')).not.toMatch(/action-pill-btn[^>]*>[\s\S]{0,80}Setup Flakeprint/);
      expect((await submit(jar, html, SETUP, BUTTON)).html).toContain('Flakeprint is already set up');
      expect(state.writes.length).toBe(m);
    } finally {
      state.files.set(CI, original);
      state.issues = issues;
      state.noPush.delete('acme/shop');
      for (const b of [...state.branches.keys()]) if (b.startsWith('flakeprint/setup')) state.branches.delete(b);
    }
  });

  it('Setup Flakeprint without any workflow: creates a tests workflow chosen from the project files', async () => {
    const SETUP = '/repos/acme/shop/setup';
    const BUTTON = 'Setup Flakeprint on acme/shop';
    const CI = '.github/workflows/ci.yml';
    const original = state.files.get(CI)!;
    const issues = state.issues;
    state.issues = [];
    state.files.delete(CI);
    state.files.set('package.json', JSON.stringify({ scripts: { test: 'vitest run' }, devDependencies: { vitest: '4.0.0' } }));
    state.files.set('package-lock.json', '{}');
    try {
      const jar = await signIn();
      const html = await page(jar, SETUP);
      expect(html).toContain('creates <code>.github/workflows/flakeprint.yml</code>');
      expect(html).toContain('Node.js (npm)');
      expect(await page(jar, '/repos/acme/shop')).toContain(`aria-label="${BUTTON}"`);

      const before = state.writes.length;
      const r = await submit(jar, html, SETUP, BUTTON);
      expect(r.html).toMatch(/"ok":true,"message":"Opened pull request #\d+: creates `.github\/workflows\/flakeprint.yml`/);
      const w = state.writes.slice(before);
      expect(w.map((x) => `${x.method} ${x.path}`)).toEqual(['POST /repos/acme/shop/git/refs', 'PUT /repos/acme/shop/contents/.github/workflows/flakeprint.yml', 'POST /repos/acme/shop/pulls']);
      expect(w[1]!.body.sha).toBeUndefined();
      const wf = Buffer.from(w[1]!.body.content, 'base64').toString('utf8');
      expect(wf).toContain('uses: actions/checkout@v7');
      expect(wf).toContain('run: npm ci');
      expect(wf).toContain('npx vitest run --reporter=default --reporter=junit --outputFile.junit=reports/junit.xml');
      expect(wf).toContain('uses: raunaksahahere/flakeprint@v0');
      expect(w[2]!.body).toMatchObject({ title: 'Add a tests workflow with Flakeprint', head: 'flakeprint/setup', base: 'main' });
      expect(w[2]!.body.body).toContain('The checks on this pull request run the new workflow');
    } finally {
      state.files.set(CI, original);
      state.files.delete('package.json');
      state.files.delete('package-lock.json');
      state.files.delete('.github/workflows/flakeprint.yml');
      state.issues = issues;
      for (const b of [...state.branches.keys()]) if (b.startsWith('flakeprint/setup')) state.branches.delete(b);
    }
  });

  it('logs: stress runs and labelled fix PRs/issues render; errors show as text', async () => {
    state.issues = [
      { number: 90, title: 'Flakeprint: proposed fix for x', body: '<!-- flakeprint-fix:aaaa -->', state: 'open', draft: true, pull_request: { merged_at: null }, user: { login: 'other-dev' }, labels: [{ name: 'flakeprint-fix' }], html_url: `${state.baseUrl}/acme/shop/pull/90`, created_at: '2026-11-28T12:00:00Z' },
      { number: 89, title: 'Flakeprint: fix needed for y', body: '', state: 'closed', user: { login: 'octo-dev' }, labels: [{ name: 'flakeprint-fix' }], html_url: `${state.baseUrl}/acme/shop/issues/89`, created_at: '2026-11-27T12:00:00Z' },
      { number: 88, title: 'unrelated bug', body: '', state: 'open', user: { login: 'octo-dev' }, labels: [], html_url: `${state.baseUrl}/acme/shop/issues/88`, created_at: '2026-11-27T12:00:00Z' },
    ];
    const jar = await signIn();
    const html = await page(jar, RUNS);
    for (const s of ['Stress runs', '/actions/runs/555', 'success', 'Fix PRs and issues', '#90', '>draft<', 'other-dev', '#89', 'closed']) expect(html, s).toContain(s);
    expect(html).not.toContain('unrelated bug');

    state.failures['GET /repos/acme/shop/issues'] = 403;
    const stressRuns = state.stressRuns;
    state.stressRuns = undefined;
    try {
      const broken = await page(jar, RUNS);
      expect(broken).toContain('Could not load fix PRs and issues: GitHub API 403');
      expect(broken).toContain('No <code>stress.yml</code> workflow in this repository.');
    } finally {
      delete state.failures['GET /repos/acme/shop/issues'];
      state.stressRuns = stressRuns;
      state.issues = [];
    }
  });

  it('fp_prefs: own limit, validated on save and on read', async () => {
    const jar = await signIn();
    expect(await page(jar, '/repos')).not.toContain('fixPrLimit');
    const overviewPath = `/repos/${OWNER}/shop`;
    const html = await page(jar, overviewPath);
    expect(html).toMatch(/name="fixPrLimit"[^>]*value="10"/);
    expect((await submit(jar, html, overviewPath, 'Save fix PR limit', { fixPrLimit: '51' })).html).toContain('Max open fix PRs must be a whole number from 0 to 50.');
    expect((await submit(jar, html, overviewPath, 'Save fix PR limit', { fixPrLimit: '2.5' })).html).toContain('Max open fix PRs must be a whole number from 0 to 50.');
    expect(jar.cookies.has('fp_prefs')).toBe(false);
    expect((await submit(jar, html, overviewPath, 'Save fix PR limit', { fixPrLimit: '4' })).html).toContain('Saved: at most 4 open fix PRs');
    expect(jar.cookies.get('fp_prefs')).toBe('4');
    expect(await page(jar, overviewPath)).toMatch(/name="fixPrLimit"[^>]*value="4"/);
    jar.cookies.set('fp_prefs', 'not-a-number');
    expect(await page(jar, overviewPath)).toMatch(/name="fixPrLimit"[^>]*value="10"/);
  });

  it('propose fix: AI down writes nothing; happy path opens a labelled draft PR; then dedupe', async () => {
    const jar = await signIn();
    const html = await page(jar, testPath);

    let before = githubWrites().length;
    const down = await submit(jar, html, testPath, fixButton);
    expect(down.html).toContain('AI unavailable, try later');
    expect(githubWrites().length).toBe(before);

    state.fixAnswer = { aiStatus: 'up', model: 'gemini-3.8-flash', servedBy: 'gemini-3.8-flash', disclaimer: 'AI-generated.', fix: { summary: 'Wait longer for the webhook', edits: [{ search: 'TIMEOUT_MS = 500', replace: 'TIMEOUT_MS = 5000' }], rationale: 'Fails only when the webhook is slow.', confidence: 'medium' } };
    const ok = await submit(jar, html, testPath, fixButton);
    expect(ok.html).toContain('Opened draft PR #100: Wait longer for the webhook');
    expect(ok.html).toContain(`href="${state.baseUrl}/acme/shop/pull/100"`);
    const ask = state.writes.find((w) => w.path === '/backend/api/v1/fix' && w.body.content === FILE)!;
    expect(ask.body).toMatchObject({ repo: 'acme/shop', path: 'test/demo.test.js', facts: { test: { name } } });
    expect(ask.auth).toBeUndefined();
    expect(state.labels.has('flakeprint-fix')).toBe(true);
    expect(state.branches.get(`flakeprint/fix-${idHash}`)).toBe(SHA);
    const commit = state.commits.at(-1)!;
    expect(commit).toMatchObject({ branch: `flakeprint/fix-${idHash}`, path: 'test/demo.test.js', content: FILE.replace('500', '5000') });
    expect(commit.sha).toMatch(/^[0-9a-f]{40}$/);
    const pr = state.issues.find((i) => i.number === 100)!;
    expect(pr).toMatchObject({ draft: true, head: `flakeprint/fix-${idHash}`, base: 'main', title: `Flakeprint: proposed fix for ${name}`, labels: [{ name: 'flakeprint-fix' }] });
    expect(pr.body).toContain(`<!-- flakeprint-fix:${idHash} -->`);
    expect(pr.body).toContain('Proposed by Flakeprint on behalf of @octo-dev. Never merged automatically');
    expect(pr.body).toContain('Confidence:** medium');
    expect(githubWrites().every((w) => w.auth?.startsWith('Bearer ghu_mocktoken'))).toBe(true);

    before = state.writes.length;
    const again = await submit(jar, html, testPath, fixButton);
    expect(again.html).toContain('Already proposed: #100 (PR, open).');
    expect(state.writes.length).toBe(before);
  });

  it('propose fix: invalid edits open an issue; the per-user limit stops; a 403 names the permission', async () => {
    const jar = await signIn();
    const html = await page(jar, testPath);
    state.issues = [];

    state.fixAnswer = { aiStatus: 'up', model: 'm', disclaimer: '', fix: { summary: 'Retry', edits: [{ search: 'not in the file', replace: 'x' }], rationale: 'r', confidence: 'low' } };
    const issue = await submit(jar, html, testPath, fixButton);
    expect(issue.html).toMatch(/Opened issue #\d+ instead of a PR because the proposed edits could not be applied/);
    const it = state.issues[0]!;
    expect(it.pull_request).toBeUndefined();
    expect(it.labels).toEqual([{ name: 'flakeprint-fix' }]);
    expect(it.body).toContain(`<!-- flakeprint-fix:${idHash} -->`);
    expect(it.body).toContain('```\n[\n  {\n    "search": "not in the file"');

    // Three open fix PRs by this user (other tests), one by someone else; limit 2.
    const mine = (n: number, login = 'octo-dev') => ({ number: n, title: 't', body: `<!-- flakeprint-fix:other${n} -->`, state: 'open' as const, draft: true, pull_request: { merged_at: null }, user: { login }, labels: [{ name: 'flakeprint-fix' }], html_url: `${state.baseUrl}/acme/shop/pull/${n}`, created_at: '2026-11-28T12:00:00Z' });
    state.issues = [mine(1), mine(2), mine(3), mine(4, 'other-dev')];
    const overviewPath = `/repos/${OWNER}/shop`;
    const prefs = await page(jar, overviewPath);
    await submit(jar, prefs, overviewPath, 'Save fix PR limit', { fixPrLimit: '2' });
    const before = githubWrites().length;
    const limited = await submit(jar, html, testPath, fixButton);
    expect(limited.html).toContain('You have 3 open fix PRs (limit 2). Close or merge some, or raise your limit.');
    expect(githubWrites().length).toBe(before);

    // The limit covers open fix PRs in other repos too (GitHub search), not just this one.
    state.issues = [];
    state.searchOpenFixPrs = 5;
    const elsewhere = await submit(jar, html, testPath, fixButton);
    expect(elsewhere.html).toContain('You have 5 open fix PRs (limit 2).');
    expect(githubWrites().length).toBe(before);
    state.searchOpenFixPrs = 0;

    await submit(jar, prefs, overviewPath, 'Save fix PR limit', { fixPrLimit: '10' });
    state.issues = [];
    state.fixAnswer = { aiStatus: 'up', model: 'm', disclaimer: '', fix: { summary: 'Wait longer', edits: [{ search: '500', replace: '5000' }], rationale: 'r', confidence: 'low' } };
    state.failures['POST /repos/acme/shop/pulls'] = 403;
    try {
      const denied = await submit(jar, html, testPath, fixButton);
      expect(denied.html).toContain('the Flakeprint GitHub App needs Pull requests: Read &amp; write — ask the repo owner to approve the updated permissions');
      // The earlier fix branch exists, so this attempt used a suffixed one.
      expect([...state.branches.keys()].filter((b) => b.startsWith(`flakeprint/fix-${idHash}-`))).toHaveLength(1);
      expect(state.issues).toHaveLength(0);
    } finally {
      delete state.failures['POST /repos/acme/shop/pulls'];
    }
  });
});
