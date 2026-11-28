import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { AppConfig } from '@/lib/config';

export interface OAuthState {
  state: string;
  verifier: string;
  next: string;
  createdAt: number;
}

export interface TokenSet {
  accessToken: string;
  /** ms epoch; undefined if the app does not expire user tokens. */
  expiresAt?: number;
  refreshToken?: string;
  refreshExpiresAt?: number;
}

export const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

/** Only same-origin absolute paths are allowed as post-login destinations (no open redirects). */
export function safeNext(next: string | null | undefined): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\') || /[\r\n]/.test(next)) return '/repos';
  return next;
}

export function newOAuthState(next: string | null | undefined): OAuthState {
  return { state: randomBytes(24).toString('base64url'), verifier: randomBytes(32).toString('base64url'), next: safeNext(next), createdAt: Date.now() };
}

export function authorizeUrl(cfg: AppConfig, s: OAuthState, redirectUri: string): string {
  const u = new URL(`${cfg.githubWebUrl}/login/oauth/authorize`);
  u.searchParams.set('client_id', cfg.clientId);
  u.searchParams.set('redirect_uri', redirectUri);
  u.searchParams.set('state', s.state);
  u.searchParams.set('code_challenge', createHash('sha256').update(s.verifier).digest('base64url'));
  u.searchParams.set('code_challenge_method', 'S256');
  u.searchParams.set('allow_signup', 'false');
  return u.toString();
}

export function stateMatches(expected: OAuthState | undefined, received: string | null, now = Date.now()): boolean {
  if (!expected || !received) return false;
  if (now - expected.createdAt > OAUTH_STATE_TTL_MS) return false;
  const a = Buffer.from(expected.state);
  const b = Buffer.from(received);
  return a.length === b.length && timingSafeEqual(a, b);
}

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  refresh_token_expires_in?: number;
  error?: string;
  error_description?: string;
}

async function tokenRequest(cfg: AppConfig, params: Record<string, string>, fetchImpl: typeof fetch): Promise<TokenSet> {
  const res = await fetchImpl(`${cfg.githubWebUrl}/login/oauth/access_token`, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'flakeprint-web' },
    body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, ...params }).toString(),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json().catch(() => ({}))) as TokenResponse;
  if (!res.ok || !body.access_token) throw new Error(`GitHub token exchange failed: ${body.error ?? res.status}${body.error_description ? ` (${body.error_description})` : ''}`);
  const now = Date.now();
  const t: TokenSet = { accessToken: body.access_token };
  if (body.expires_in) t.expiresAt = now + body.expires_in * 1000;
  if (body.refresh_token) t.refreshToken = body.refresh_token;
  if (body.refresh_token_expires_in) t.refreshExpiresAt = now + body.refresh_token_expires_in * 1000;
  return t;
}

export function exchangeCode(cfg: AppConfig, code: string, verifier: string, redirectUri: string, fetchImpl: typeof fetch = fetch) {
  return tokenRequest(cfg, { code, redirect_uri: redirectUri, code_verifier: verifier }, fetchImpl);
}

export function refreshTokens(cfg: AppConfig, refreshToken: string, fetchImpl: typeof fetch = fetch) {
  return tokenRequest(cfg, { grant_type: 'refresh_token', refresh_token: refreshToken }, fetchImpl);
}
