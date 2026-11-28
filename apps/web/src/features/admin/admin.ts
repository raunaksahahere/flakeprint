import 'server-only';
import { backendConfig } from '@/features/history/backend';

/** Same pattern the backend accepts. */
export const REPO_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
export const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** FLAKEPRINT_ADMINS: comma-separated GitHub logins (case-insensitive, like GitHub). */
export function isAdmin(login: string, env: Record<string, string | undefined> = process.env): boolean {
  const admins = (env.FLAKEPRINT_ADMINS ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
  return admins.includes(login.toLowerCase());
}

export interface AdminBackend {
  url: string;
  key: string;
}

/** Backend URL + admin key (the backend's FLAKEPRINT_ADMIN_KEY). Never sent to the browser. */
export function adminBackend(env: Record<string, string | undefined> = process.env): AdminBackend | undefined {
  const b = backendConfig(env);
  const key = env.FLAKEPRINT_ADMIN_KEY;
  return b && key ? { url: b.url, key } : undefined;
}

/** `owner/name` → `owner/name` with each part URL-encoded. Callers validate with REPO_RE first. */
export function repoPath(repo: string): string {
  return repo.split('/').map(encodeURIComponent).join('/');
}

export type AdminResponse<T> = { ok: true; status: number; body: T } | { ok: false; error: string };

export async function adminFetch<T>(b: AdminBackend, login: string, method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown, timeoutMs = 20_000): Promise<AdminResponse<T>> {
  try {
    const res = await fetch(`${b.url}${path}`, {
      method,
      headers: { authorization: `Bearer ${b.key}`, 'x-flakeprint-admin': login, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const json = (await res.json().catch(() => ({}))) as T & { error?: string };
    return res.ok ? { ok: true, status: res.status, body: json } : { ok: false, error: `${json.error ?? 'request failed'} (backend returned ${res.status})` };
  } catch (e) {
    return { ok: false, error: `backend unreachable: ${(e as Error).message}` };
  }
}

/** Only http(s) links from the backend are rendered as links. */
export function safeHref(url: unknown): string | undefined {
  return typeof url === 'string' && /^https?:\/\//.test(url) ? url : undefined;
}

export interface TokenCheck {
  permission: string;
  ok: boolean;
  detail: string;
}

/** What a Server Action returns to the admin UI. */
export interface ActionResult {
  ok: boolean;
  message: string;
  url?: string;
  checks?: TokenCheck[];
}

export interface AdminRepo {
  repo: string;
  tracked: number;
  flaky: number;
  broken: number;
  critical: number;
  ciMinutesLost: number;
  lastRecordedAt: string | null;
  flakyTests: Array<{ idHash: string; name: string; file: string | null; health: string; flakeRate: string }>;
}

export interface AdminLogs {
  stressRuns: Array<{ repo: string; runId: number; url: string; status: string; conclusion: string | null; ref: string; createdAt: string }>;
  fixes: Array<{ repo: string; kind: 'pr' | 'issue'; number: number; url: string; title: string; state: 'open' | 'closed' | 'merged'; draft: boolean; idHash: string | null; createdAt: string }>;
  errors: string[];
}

export interface AdminSettings {
  settings: { fixPrLimit: number; autoFix: boolean };
  stored: boolean;
  source: string | null;
}
