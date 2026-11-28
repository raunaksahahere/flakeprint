import type { Job } from './db.ts';

export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export interface PageInput {
  startedAt: string;
  detector: string;
  stats: { shards: number; repos: number; deliveries: number; queued: number; analyses: number };
  repos: Array<{ repo: string; shards: number; last: string }>;
  jobs: Job[];
  analyses: Array<{ id: number; repo: string; sha: string; created_at: string; counts: Record<string, number> }>;
  ai: boolean;
  github: boolean;
  webhooks: boolean;
}

/** Read-only status page: what the backend is doing. No secrets, no test output. */
export function statusPage(p: PageInput): string {
  const on = (b: boolean) => (b ? '<span class="ok">on</span>' : '<span class="off">off</span>');
  const rows = (cells: unknown[][]) => cells.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Flakeprint backend</title>
<style>:root{color-scheme:light dark}body{font:15px/1.5 system-ui,sans-serif;margin:0 auto;max-width:1000px;padding:16px}table{border-collapse:collapse;width:100%;margin:8px 0}th,td{border:1px solid #8884;padding:4px 8px;text-align:left}code{font-family:ui-monospace,monospace}.ok{color:#2a2}.off{color:#a60}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px}.grid div{border:1px solid #8884;padding:8px}.grid b{display:block;font-size:22px}</style></head><body>
<h1>Flakeprint backend</h1>
<p>Detector <code>${esc(p.detector)}</code> · up since ${esc(p.startedAt)} · GitHub sync ${on(p.github)} · webhooks ${on(p.webhooks)} · AI explanations ${p.ai ? '<span class="ok">up</span>' : '<span class="off">down (no GEMINI_API_KEY or LOCAL_LLM_URL)</span>'}</p>
<div class="grid"><div><b>${p.stats.repos}</b>repositories</div><div><b>${p.stats.shards}</b>mirrored attempts</div><div><b>${p.stats.analyses}</b>analyses</div><div><b>${p.stats.deliveries}</b>webhook deliveries</div><div><b>${p.stats.queued}</b>queued jobs</div></div>
<h2>Repositories</h2>
<table><tr><th>Repository</th><th>Recorded attempts</th><th>Last recorded</th></tr>${rows(p.repos.map((r) => [r.repo, r.shards, r.last]))}</table>
<h2>Recent jobs</h2>
<table><tr><th>#</th><th>Kind</th><th>Repository</th><th>Status</th><th>Updated</th><th>Result</th></tr>${rows(p.jobs.map((j) => [j.id, j.kind, j.repo ?? '', j.status, j.updatedAt, j.error ?? JSON.stringify(j.result ?? '').slice(0, 120)]))}</table>
<h2>Recent analyses</h2>
<table><tr><th>#</th><th>Repository</th><th>Commit</th><th>When</th><th>Confirmed flaky</th><th>New failures</th><th>Broken</th></tr>${rows(p.analyses.map((a) => [a.id, a.repo, a.sha.slice(0, 7), a.created_at, a.counts['confirmed-flaky'] ?? 0, a.counts['new-failure'] ?? 0, a.counts.broken ?? 0]))}</table>
<p><a href="/admin">Admin</a> (sign in with GitHub) · The API is public: no key needed. Costly calls (AI, stress, tickets) have hourly limits per client.</p>
<p>API: <code>GET /healthz</code>, <code>POST /api/v1/analyze</code>, <code>/api/v1/repos/{owner}/{repo}/{overview|tests|analytics|ingest|sync|stress}</code>, <code>/api/v1/repos/{owner}/{repo}/tests/{id}/{explain|ticket}</code>, <code>/api/v1/orgs/{org}/overview</code>, <code>POST /webhooks/github</code>. See backend/README.md.</p>
</body></html>`;
}

const STYLE = `:root{color-scheme:light dark}body{font:15px/1.5 system-ui,sans-serif;margin:0 auto;max-width:1000px;padding:16px}table{border-collapse:collapse;width:100%;margin:8px 0}th,td{border:1px solid #8884;padding:4px 8px;text-align:left;vertical-align:top}code,td small{font-family:ui-monospace,monospace}.btn{display:inline-block;padding:8px 14px;border:1px solid #8888;border-radius:6px;background:#2da44e;color:#fff;text-decoration:none;font:inherit;cursor:pointer}.btn.plain{background:transparent;color:inherit}form{display:inline}.warn{color:#a60}`;

export interface AdminInput {
  configured: boolean;
  login?: string;
  admin: boolean;
  csrf?: string;
  notice?: string;
  retentionDays: number;
  audit: Array<{ id: number; at: string; actor: string; role: string; action: string; target: string | null; detail: string | null; ip: string | null }>;
}

/** Admin page: GitHub sign-in, then the audit log and retention. Plain HTML forms, no scripts. */
export function adminPage(p: AdminInput): string {
  const head = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Flakeprint admin</title><style>${STYLE}</style></head><body><p><a href="/">← Backend status</a></p><h1>Flakeprint admin</h1>`;
  const signOut = p.login ? `<form method="post" action="/auth/logout"><input type="hidden" name="csrf" value="${esc(p.csrf)}"><button class="btn plain" type="submit">Sign out</button></form>` : '';
  let body: string;
  if (!p.configured) body = `<p class="warn">GitHub sign-in is not configured on this backend (set GITHUB_OAUTH_CLIENT_ID, GITHUB_OAUTH_CLIENT_SECRET and FLAKEPRINT_ADMINS).</p>`;
  else if (!p.login) body = `<p>Admins sign in with their GitHub account. Flakeprint never sees your password and does not keep your GitHub token.</p><p><a class="btn" href="/auth/github">Sign in with GitHub</a></p>`;
  else if (!p.admin) body = `<p>Signed in as <b>${esc(p.login)}</b>, who is not an admin of this backend (FLAKEPRINT_ADMINS). Everything else on this backend is public and works without signing in.</p><p>${signOut}</p>`;
  else
    body = `<p>Signed in as <b>${esc(p.login)}</b> (admin). ${signOut}</p>${p.notice ? `<p role="status"><b>${esc(p.notice)}</b></p>` : ''}
<h2>Retention</h2><p>Deletes mirrored history, deliveries, finished jobs and audit entries older than ${p.retentionDays} days. GitHub keeps the source history.</p>
<form method="post" action="/admin/prune"><input type="hidden" name="csrf" value="${esc(p.csrf)}"><button class="btn" type="submit">Prune now</button></form>
<h2>Audit log</h2><p>Every write, AI request, stress run, ticket and sign-in, with the GitHub login (admins) or <code>public</code> and the client IP.</p>
<table><tr><th>#</th><th>When</th><th>Who</th><th>Action</th><th>Target</th><th>Detail</th><th>IP</th></tr>${p.audit.map((a) => `<tr><td>${a.id}</td><td>${esc(a.at.slice(0, 19))}</td><td>${esc(a.actor)}</td><td>${esc(a.action)}</td><td>${esc(a.target ?? '')}</td><td><small>${esc((a.detail ?? '').slice(0, 160))}</small></td><td>${esc(a.ip ?? '')}</td></tr>`).join('')}</table>`;
  return `${head}${body}</body></html>`;
}
