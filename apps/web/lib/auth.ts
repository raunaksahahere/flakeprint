import 'server-only';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import type { NextRequest, NextResponse } from 'next/server';
import { getConfig } from './config.ts';
import type { AppConfig } from './config.ts';
import { GitHubClient } from './github.ts';
import { refreshTokens } from './oauth.ts';
import { SESSION_COOKIE, SESSION_MAX_AGE_S, cookieOptions, readSession, sealSession, tokenState } from './session.ts';
import type { Session } from './session.ts';

export function appOrigin(req: NextRequest): string {
  return (process.env.APP_URL || req.nextUrl.origin).replace(/\/+$/, '');
}

export async function currentSession(cfg: AppConfig = getConfig()): Promise<Session | undefined> {
  const store = await cookies();
  return readSession(store.get(SESSION_COOKIE)?.value, cfg.sessionSecret);
}

/** For Server Components: a usable session + client, or a redirect to sign-in / token refresh. */
export async function requirePageSession(nextPath: string): Promise<{ session: Session; gh: GitHubClient; cfg: AppConfig }> {
  const cfg = getConfig();
  const session = await currentSession(cfg);
  const next = encodeURIComponent(nextPath);
  if (!session) redirect(`/?next=${next}`);
  const state = tokenState(session);
  if (state === 'refresh') redirect(`/api/auth/refresh?next=${next}`);
  if (state === 'expired') redirect(`/api/auth/login?next=${next}`);
  return { session, gh: new GitHubClient(session.token.accessToken, cfg.githubApiUrl), cfg };
}

/**
 * For Route Handlers: returns the session, refreshing an expired access token inline. Call
 * `persist(res)` on the response to store a refreshed session.
 */
export async function requireApiSession(req: NextRequest): Promise<
  | { ok: true; session: Session; gh: GitHubClient; cfg: AppConfig; persist: (res: NextResponse) => NextResponse }
  | { ok: false; status: 401 }
> {
  const cfg = getConfig();
  let session = readSession(req.cookies.get(SESSION_COOKIE)?.value, cfg.sessionSecret);
  if (!session) return { ok: false, status: 401 };
  let refreshed = false;
  const state = tokenState(session);
  if (state === 'expired') return { ok: false, status: 401 };
  if (state === 'refresh') {
    try {
      session = { ...session, token: await refreshTokens(cfg, session.token.refreshToken!) };
      refreshed = true;
    } catch {
      return { ok: false, status: 401 };
    }
  }
  const s = session;
  const secure = appOrigin(req).startsWith('https://');
  return {
    ok: true,
    session: s,
    cfg,
    gh: new GitHubClient(s.token.accessToken, cfg.githubApiUrl),
    persist: (res) => {
      if (refreshed) res.cookies.set(SESSION_COOKIE, sealSession(s, cfg.sessionSecret), cookieOptions(secure, SESSION_MAX_AGE_S));
      return res;
    },
  };
}
