import type { Job } from './db.ts';

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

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
<p>Detector <code>${esc(p.detector)}</code> · up since ${esc(p.startedAt)} · GitHub sync ${on(p.github)} · webhooks ${on(p.webhooks)} · AI explanations ${on(p.ai)}</p>
<div class="grid"><div><b>${p.stats.repos}</b>repositories</div><div><b>${p.stats.shards}</b>mirrored attempts</div><div><b>${p.stats.analyses}</b>analyses</div><div><b>${p.stats.deliveries}</b>webhook deliveries</div><div><b>${p.stats.queued}</b>queued jobs</div></div>
<h2>Repositories</h2>
<table><tr><th>Repository</th><th>Recorded attempts</th><th>Last recorded</th></tr>${rows(p.repos.map((r) => [r.repo, r.shards, r.last]))}</table>
<h2>Recent jobs</h2>
<table><tr><th>#</th><th>Kind</th><th>Repository</th><th>Status</th><th>Updated</th><th>Result</th></tr>${rows(p.jobs.map((j) => [j.id, j.kind, j.repo ?? '', j.status, j.updatedAt, j.error ?? JSON.stringify(j.result ?? '').slice(0, 120)]))}</table>
<h2>Recent analyses</h2>
<table><tr><th>#</th><th>Repository</th><th>Commit</th><th>When</th><th>Confirmed flaky</th><th>New failures</th><th>Broken</th></tr>${rows(p.analyses.map((a) => [a.id, a.repo, a.sha.slice(0, 7), a.created_at, a.counts['confirmed-flaky'] ?? 0, a.counts['new-failure'] ?? 0, a.counts.broken ?? 0]))}</table>
<p>API: <code>GET /healthz</code>, <code>POST /api/v1/analyze</code>, <code>/api/v1/repos/{owner}/{repo}/{overview|tests|analytics|ingest|sync|stress}</code>, <code>/api/v1/repos/{owner}/{repo}/tests/{id}/{explain|ticket}</code>, <code>/api/v1/orgs/{org}/overview</code>, <code>POST /webhooks/github</code>. See backend/README.md.</p>
</body></html>`;
}
