import { redirect } from 'next/navigation';
import { currentSession } from '@/features/auth/guard';
import { ConfigError, getConfig } from '@/lib/config';
import { safeNext } from '@/features/auth/oauth';
import { Panel } from '@/components/ui';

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
      <p>See which tests failed and then passed on the same commit with the same settings, with links to both runs.</p>
      {sp.error ? <p role="alert">{sp.error}</p> : null}
      {configError ? (
        <Panel>
          <b>Not configured.</b> {configError}
        </Panel>
      ) : (
        <p>
          <a href={`/api/auth/login?next=${next}`}>Sign in with GitHub</a>
        </p>
      )}
      <p>Flakeprint writes to a repository only when someone with write access clicks an action (Run stress, Propose fix); fix PRs are drafts and never merged automatically. You will only see repositories that both you and the app installation can access. History stays on the <code>flakeprint-data</code> branch of each repository.</p>
    </>
  );
}
