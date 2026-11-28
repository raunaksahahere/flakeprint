'use server';
import { revalidatePath } from 'next/cache';
import { currentSession } from '@/features/auth/guard';
import { ID_RE, REPO_RE, adminBackend, adminFetch, isAdmin, repoPath, safeHref } from './admin';
import type { ActionResult, AdminResponse, AdminSettings, TokenCheck } from './admin';

type Call = <T>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown, timeoutMs?: number) => Promise<AdminResponse<T>>;

/** Every action re-checks the session and FLAKEPRINT_ADMINS; a rendered page proves nothing. */
async function asAdmin(fn: (call: Call) => Promise<ActionResult>): Promise<ActionResult> {
  const session = await currentSession().catch(() => undefined);
  if (!session || !isAdmin(session.user.login)) return { ok: false, message: 'Not allowed: sign in with an admin account.' };
  const b = adminBackend();
  if (!b) return { ok: false, message: 'Set FLAKEPRINT_BACKEND_URL and FLAKEPRINT_ADMIN_KEY.' };
  return fn((method, path, body, timeoutMs) => adminFetch(b, session.user.login, method, path, body, timeoutMs));
}

function repoOf(fd: FormData): string | undefined {
  const r = String(fd.get('repo') ?? '');
  return REPO_RE.test(r) ? r : undefined;
}

const fail = (message: string): ActionResult => ({ ok: false, message });

export async function syncRepo(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return asAdmin(async (call) => {
    const repo = repoOf(fd);
    if (!repo) return fail('Invalid repository.');
    const r = await call<{ job?: number }>('POST', `/api/v1/repos/${repoPath(repo)}/sync`);
    if (!r.ok) return fail(r.error);
    revalidatePath('/admin');
    return { ok: true, message: `Sync queued for ${repo} (job ${r.body.job ?? '?'}).` };
  });
}

export async function stressRepo(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return asAdmin(async (call) => {
    const repo = repoOf(fd);
    if (!repo) return fail('Invalid repository.');
    const runs = Number(fd.get('runs'));
    const ref = String(fd.get('ref') ?? '').trim();
    if (!Number.isInteger(runs) || runs < 1 || runs > 10) return fail('Runs must be an integer from 1 to 10.');
    if (!/^[A-Za-z0-9._/-]{1,100}$/.test(ref) || ref.includes('..')) return fail('Invalid ref.');
    const r = await call<{ job?: number; note?: string }>('POST', `/api/v1/repos/${repoPath(repo)}/stress`, { runs, ref });
    if (!r.ok) return fail(r.error);
    revalidatePath('/admin');
    return { ok: true, message: `Stress run queued for ${repo} (job ${r.body.job ?? '?'})${r.body.note ? `: ${r.body.note}` : '.'}` };
  });
}

export async function proposeFix(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return asAdmin(async (call) => {
    const repo = repoOf(fd);
    const idHash = String(fd.get('idHash') ?? '');
    if (!repo || !ID_RE.test(idHash)) return fail('Invalid repository or test.');
    // Generating a fix can take as long as an AI explanation.
    const r = await call<{ kind: 'pr' | 'issue' | 'skipped'; url?: string; reason: string }>('POST', `/api/v1/repos/${repoPath(repo)}/tests/${encodeURIComponent(idHash)}/fix`, undefined, 120_000);
    if (!r.ok) return fail(r.error);
    revalidatePath('/admin');
    const what = r.body.kind === 'pr' ? 'Opened a fix PR' : r.body.kind === 'issue' ? 'Opened an issue' : 'Skipped';
    const url = safeHref(r.body.url);
    return { ok: r.body.kind !== 'skipped', message: `${what}: ${r.body.reason}`, ...(url ? { url } : {}) };
  });
}

export async function saveSettings(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return asAdmin(async (call) => {
    const raw = String(fd.get('fixPrLimit') ?? '').trim();
    const fixPrLimit = Number(raw);
    if (!/^\d+$/.test(raw) || fixPrLimit > 50) return fail('Max open fix PRs must be an integer from 0 to 50.');
    const r = await call<AdminSettings>('PUT', '/api/v1/admin/settings', { fixPrLimit, autoFix: fd.get('autoFix') === 'on' });
    if (!r.ok) return fail(r.error);
    revalidatePath('/admin');
    return { ok: true, message: `Saved: max ${r.body.settings?.fixPrLimit} open fix PRs, automatic fixes ${r.body.settings?.autoFix ? 'on' : 'off'}.` };
  });
}

export async function checkToken(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return asAdmin(async (call) => {
    const repo = repoOf(fd);
    if (!repo) return fail('Invalid repository.');
    const r = await call<{ checks?: TokenCheck[] }>('GET', `/api/v1/admin/token-check?repo=${encodeURIComponent(repo)}`);
    if (!r.ok) return fail(r.error);
    const checks = r.body.checks ?? [];
    const missing = checks.filter((c) => !c.ok).length;
    return { ok: missing === 0, message: missing ? `${missing} of ${checks.length} checks failed for ${repo}.` : `All ${checks.length} checks passed for ${repo}.`, checks };
  });
}
