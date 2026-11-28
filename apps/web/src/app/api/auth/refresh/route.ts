import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { appOrigin, requireApiSession } from '@/features/auth/guard';
import { safeNext } from '@/features/auth/oauth';

export const dynamic = 'force-dynamic';

/** Refreshes an expired user token, then returns to `next`. Falls back to a fresh sign-in. */
export async function GET(req: NextRequest) {
  const origin = appOrigin(req);
  const next = safeNext(req.nextUrl.searchParams.get('next'));
  const auth = await requireApiSession(req);
  if (!auth.ok) return NextResponse.redirect(`${origin}/api/auth/login?next=${encodeURIComponent(next)}`);
  return auth.persist(NextResponse.redirect(`${origin}${next}`));
}
