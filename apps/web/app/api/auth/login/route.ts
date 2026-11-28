import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { appOrigin } from '@/lib/auth';
import { getConfig } from '@/lib/config';
import { OAUTH_STATE_TTL_MS, authorizeUrl, newOAuthState } from '@/lib/oauth';
import { seal } from '@/lib/seal';
import { OAUTH_COOKIE, cookieOptions } from '@/lib/session';

export const dynamic = 'force-dynamic';

export function GET(req: NextRequest) {
  const cfg = getConfig();
  const origin = appOrigin(req);
  const state = newOAuthState(req.nextUrl.searchParams.get('next'));
  const res = NextResponse.redirect(authorizeUrl(cfg, state, `${origin}/api/auth/callback`));
  res.cookies.set(OAUTH_COOKIE, seal(state, cfg.sessionSecret, 'oauth'), cookieOptions(origin.startsWith('https://'), OAUTH_STATE_TTL_MS / 1000));
  return res;
}
