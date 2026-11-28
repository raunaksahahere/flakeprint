import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

const mac = (secret: string, data: string) => createHmac('sha256', secret).update(data).digest('base64url');
function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** GitHub webhook signature (X-Hub-Signature-256), constant time. */
export function verifyGithubSignature(secret: string, body: Buffer, header: string | undefined): boolean {
  if (!header?.startsWith('sha256=')) return false;
  return safeEqual('sha256=' + createHmac('sha256', secret).update(body).digest('hex'), header);
}

/**
 * Admin sign-in ("Sign in with GitHub"). GitHub keeps the account; the backend keeps nothing but a
 * signed cookie with the GitHub login and an expiry. No session table and no stored GitHub token:
 * the OAuth token is used once to read the login, then dropped.
 */
export interface Session {
  login: string;
  id: number;
  exp: number;
}

export const SESSION_COOKIE = 'fp_session';
export const STATE_COOKIE = 'fp_oauth_state';
export const SESSION_HOURS = 12;

export function signSession(secret: string, s: Session): string {
  const data = Buffer.from(JSON.stringify(s)).toString('base64url');
  return `${data}.${mac(secret, 'session:' + data)}`;
}

export function readSession(secret: string, value: string | undefined): Session | undefined {
  const [data, sig] = (value ?? '').split('.');
  if (!data || !sig || !safeEqual(sig, mac(secret, 'session:' + data))) return undefined;
  try {
    const s = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as Session;
    return typeof s.login === 'string' && typeof s.id === 'number' && typeof s.exp === 'number' && s.exp > Date.now() ? s : undefined;
  } catch {
    return undefined;
  }
}

/** Per-session CSRF token for admin forms and admin API calls (sent as x-flakeprint-csrf). */
export const csrfToken = (secret: string, s: Session) => mac(secret, `csrf:${s.id}:${s.exp}`);
export const checkCsrf = (secret: string, s: Session, token: unknown) => typeof token === 'string' && safeEqual(token, csrfToken(secret, s));

export const randomToken = () => randomBytes(24).toString('base64url');

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    try {
      out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      // malformed escape in someone else's cookie: ignore it
    }
  }
  return out;
}

export function cookie(name: string, value: string, o: { maxAge: number; secure: boolean; path?: string }): string {
  return `${name}=${encodeURIComponent(value)}; Path=${o.path ?? '/'}; Max-Age=${o.maxAge}; HttpOnly; SameSite=Lax${o.secure ? '; Secure' : ''}`;
}

/** FLAKEPRINT_ADMINS: comma-separated GitHub logins (or numeric user IDs). Checked on every request. */
export function isAdmin(admins: string[], s: Session | undefined): boolean {
  if (!s) return false;
  return admins.some((a) => a.toLowerCase() === s.login.toLowerCase() || a === String(s.id));
}
