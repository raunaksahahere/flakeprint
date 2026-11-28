import type { TokenSet } from './oauth.ts';
import { seal, unseal } from './seal.ts';

export const SESSION_COOKIE = 'fp_session';
export const OAUTH_COOKIE = 'fp_oauth';
export const SESSION_MAX_AGE_S = 7 * 24 * 3600;

export interface Session {
  v: 1;
  token: TokenSet;
  user: { login: string; id: number; avatarUrl: string; name?: string | null };
  createdAt: number;
}

export function sealSession(s: Session, secret: string): string {
  return seal(s, secret, 'session');
}

export function readSession(raw: string | undefined, secret: string): Session | undefined {
  const s = unseal<Session>(raw, secret, 'session');
  if (!s || s.v !== 1 || !s.token?.accessToken || !s.user?.login) return undefined;
  if (Date.now() - s.createdAt > SESSION_MAX_AGE_S * 1000) return undefined;
  return s;
}

/** 'ok' | 'refresh' (access token expired, refresh token usable) | 'expired' (must sign in again). */
export function tokenState(s: Session, now = Date.now()): 'ok' | 'refresh' | 'expired' {
  const t = s.token;
  if (!t.expiresAt || t.expiresAt - 60_000 > now) return 'ok';
  if (t.refreshToken && (!t.refreshExpiresAt || t.refreshExpiresAt > now)) return 'refresh';
  return 'expired';
}

export function cookieOptions(secure: boolean, maxAge: number) {
  return { httpOnly: true, secure, sameSite: 'lax' as const, path: '/', maxAge };
}
