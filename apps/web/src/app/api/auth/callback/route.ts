import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { appOrigin } from '@/features/auth/guard';
import { getConfig } from '@/lib/config';
import { GitHubClient } from '@/lib/github';
import { exchangeCode, stateMatches } from '@/features/auth/oauth';
import type { OAuthState } from '@/features/auth/oauth';
import { unseal } from '@/features/auth/seal';
import { OAUTH_COOKIE, SESSION_COOKIE, SESSION_MAX_AGE_S, cookieOptions, sealSession } from '@/features/auth/session';

export const dynamic = 'force-dynamic';

function fail(origin: string, reason: string) {
  const res = NextResponse.redirect(`${origin}/?error=${encodeURIComponent(reason)}`);
  res.cookies.delete(OAUTH_COOKIE);
  return res;
}

export async function GET(req: NextRequest) {
  const cfg = getConfig();
  const origin = appOrigin(req);
  const params = req.nextUrl.searchParams;
  if (params.get('error')) return fail(origin, params.get('error') === 'access_denied' ? 'Sign-in was cancelled.' : 'GitHub returned an error.');
  const expected = unseal<OAuthState>(req.cookies.get(OAUTH_COOKIE)?.value, cfg.sessionSecret, 'oauth');
  const code = params.get('code');
  if (!code || !stateMatches(expected, params.get('state'))) return fail(origin, 'Sign-in expired or was tampered with. Please try again.');
  try {
    const token = await exchangeCode(cfg, code, expected!.verifier, `${origin}/api/auth/callback`);
    const user = await new GitHubClient(token.accessToken, cfg.githubApiUrl).getUser();
    const session = { v: 1 as const, token, user: { login: user.login, id: user.id, avatarUrl: user.avatar_url, name: user.name ?? null }, createdAt: Date.now() };
    const res = NextResponse.redirect(`${origin}${expected!.next}`);
    res.cookies.delete(OAUTH_COOKIE);
    res.cookies.set(SESSION_COOKIE, sealSession(session, cfg.sessionSecret), cookieOptions(origin.startsWith('https://'), SESSION_MAX_AGE_S));
    return res;
  } catch {
    return fail(origin, 'Could not complete sign-in with GitHub.');
  }
}
