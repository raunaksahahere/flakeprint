import { redirect } from 'next/navigation';
import { currentSession } from '@/features/auth/guard';
import { safeNext } from '@/features/auth/oauth';
import { LandingPage } from '@/features/landing/LandingPage';
import { ConfigError, getConfig } from '@/lib/config';

export const dynamic = 'force-dynamic';

export default async function Home({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  const sp = await searchParams;
  let configError: string | undefined;
  let user: string | undefined;
  try {
    getConfig();
    const session = await currentSession();
    // After sign-in (or when sent here with ?next=), go straight to the page that was asked for.
    if (session && sp.next) redirect(safeNext(sp.next));
    user = session?.user.login;
  } catch (e) {
    if (e instanceof ConfigError) configError = e.message;
    else throw e;
  }
  const signInHref = `/api/auth/login?next=${encodeURIComponent(safeNext(sp.next))}`;
  return <LandingPage signInHref={configError ? undefined : signInHref} signedInAs={user} error={sp.error} configError={configError} />;
}
