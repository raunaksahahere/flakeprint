import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { appOrigin } from '@/features/auth/guard';
import { SESSION_COOKIE } from '@/features/auth/session';

export const dynamic = 'force-dynamic';

export function POST(req: NextRequest) {
  const origin = appOrigin(req);
  // CSRF: only accept same-origin form posts.
  const from = req.headers.get('origin');
  if (from && from.replace(/\/+$/, '') !== origin) return new NextResponse('Forbidden', { status: 403 });
  const res = NextResponse.redirect(`${origin}/`, { status: 303 });
  res.cookies.delete(SESSION_COOKIE);
  return res;
}
