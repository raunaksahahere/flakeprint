import { redirect } from 'next/navigation';
import { currentSession } from '@/lib/auth';
import { ConfigError, getConfig } from '@/lib/config';
import { safeNext } from '@/lib/oauth';

export const dynamic = 'force-dynamic';

export default async function Home({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  const sp = await searchParams;
  let configError: string | undefined;
  try {
    getConfig();
    if (await currentSession()) redirect(safeNext(sp.next));
  } catch (e) {
    if (e instanceof ConfigError) configError = e.message;
    else throw e;
  }
  const next = encodeURIComponent(safeNext(sp.next));
  return (
    <>
      <h1>Flakeprint</h1>
      <p className="muted">See which tests failed and then passed on the same commit with the same settings, with links to both runs.</p>
      {sp.error ? <p className="error" role="alert">{sp.error}</p> : null}
      {configError ? (
        <div className="panel"><b>Not configured.</b> <span className="muted">{configError}</span></div>
      ) : (
        <p><a className="btn primary" href={`/api/auth/login?next=${next}`}>Sign in with GitHub</a></p>
      )}
      <p className="muted">Read-only GitHub App. You will only see repositories that both you and the app installation can access. History stays on the <code>flakeprint-data</code> branch of each repository.</p>
    </>
  );
}
