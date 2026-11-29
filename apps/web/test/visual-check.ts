// Dev helper (not part of CI): renders the live run page in headless Chromium/Brave via CDP and
// saves screenshots. Requires a Chromium binary (BROWSER_BIN). OUT_DIR=dir, WIDTH=390 for a phone.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { CLIENT_ID, CLIENT_SECRET, RUN_ID, addShard, demoShard, startMockGitHub } from './mock-github';

const OUT = process.env.OUT_DIR ?? '.';
const BROWSER = process.env.BROWSER_BIN ?? 'brave-browser';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const mock = await startMockGitHub();
const s = mock.state;
s.runAttempt = 2; s.runStatus = 'completed'; s.runConclusion = 'failure';
s.jobs = { 2: { status: 'completed', conclusion: 'failure', steps: [{ name: 'Set up job', status: 'completed', conclusion: 'success' }, { name: 'Run tests', status: 'completed', conclusion: 'failure' }, { name: 'Flakeprint', status: 'completed', conclusion: 'failure' }] } };
addShard(s, demoShard(1, s.baseUrl)); addShard(s, demoShard(2, s.baseUrl));
const port = 3917;
const base = `http://127.0.0.1:${port}`;
const app = spawn('pnpm', ['exec', 'next', 'start', '-p', String(port), '-H', '127.0.0.1'], { env: { ...process.env, APP_URL: base, GITHUB_APP_CLIENT_ID: CLIENT_ID, GITHUB_APP_CLIENT_SECRET: CLIENT_SECRET, GITHUB_APP_SLUG: 'flakeprint-test', SESSION_SECRET: 'visual-check-secret-0123456789abcdefghij', GITHUB_WEB_URL: s.baseUrl, GITHUB_API_URL: s.baseUrl }, stdio: 'ignore', detached: true });
for (let i = 0; i < 50; i++) { try { await fetch(base); break; } catch { await sleep(200); } }

// Sign in through the real flow to get a session cookie.
const login = await fetch(`${base}/api/auth/login?next=/repos`, { redirect: 'manual' });
const oauth = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
const gh = await fetch(login.headers.get('location')!, { redirect: 'manual' });
const cb = await fetch(gh.headers.get('location')!, { redirect: 'manual', headers: { cookie: oauth } });
const session = cb.headers.getSetCookie().map((c) => c.split(';')[0]!).find((c) => c.startsWith('fp_session='))!.slice('fp_session='.length);

const browser = spawn(BROWSER, ['--headless=new', '--remote-debugging-port=9334', '--no-first-run', '--user-data-dir=' + OUT + '/profile', '--window-size=1280,1600', 'about:blank'], { stdio: 'ignore' });
let ws = '';
for (let i = 0; i < 50 && !ws; i++) { try { ws = ((await (await fetch('http://127.0.0.1:9334/json/list')).json()) as Array<{ type: string; webSocketDebuggerUrl: string }>).find((t) => t.type === 'page')!.webSocketDebuggerUrl; } catch { await sleep(200); } }
const sock = new WebSocket(ws);
await new Promise((r) => sock.addEventListener('open', r));
let id = 0;
const pending = new Map<number, (v: any) => void>();
sock.addEventListener('message', (e) => { const m = JSON.parse(String(e.data)); if (m.id && pending.has(m.id)) { pending.get(m.id)!(m.result); pending.delete(m.id); } });
const cdp = (method: string, params: object = {}) => new Promise<any>((r) => { const n = ++id; pending.set(n, r); sock.send(JSON.stringify({ id: n, method, params })); });
await cdp('Network.enable');
if (process.env.WIDTH) await cdp('Emulation.setDeviceMetricsOverride', { width: Number(process.env.WIDTH), height: 900, deviceScaleFactor: 1, mobile: true });
await cdp('Network.setCookie', { name: 'fp_session', value: session, url: base });
const csv = await (await fetch(`${base}/api/repos/acme/shop/export?format=csv`, { headers: { cookie: `fp_session=${session}` } })).text();
const flakyId = csv.split('\n').find((l) => l.includes('demo flaky'))!.split(',')[1];
const PAGES = [
  ['landing', '/', 'light'],
  ['repos', '/repos', 'light'],
  ['overview', '/repos/acme/shop', 'light'],
  ['run', `/repos/acme/shop/runs/${RUN_ID}`, 'light'],
  ['tests-flaky', '/repos/acme/shop/tests?state=flaky', 'light'],
  ['test', `/repos/acme/shop/tests/${flakyId}`, 'light'],
  ['analytics', '/repos/acme/shop/analytics?period=day', 'light'],
  ['setup', '/repos/acme/shop/setup', 'light'],
  ['inputs', '/inputs', 'light'],
] as const;
for (const [name, path, scheme] of PAGES) {
  await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
  await cdp('Page.navigate', { url: base + path });
  await sleep(3000);
  const shot = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
  writeFileSync(`${OUT}/${name}.png`, Buffer.from(shot.data, 'base64'));
  const txt = await cdp('Runtime.evaluate', { expression: 'document.body.innerText.slice(0, 600)', returnByValue: true });
  console.log(`--- ${name}\n${txt.result.value}`);
}
sock.close(); browser.kill(); process.kill(-app.pid!, 'SIGTERM'); await mock.close();
process.exit(0);
