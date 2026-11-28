import { requirePageSession } from '@/features/auth/guard';
import { FixPrefs } from '@/features/actions/sections';
import { RepoList } from '@/features/repos/RepoList';
import { accessibleRepos } from '@/features/repos/repos';

export const dynamic = 'force-dynamic';

export default async function ReposPage() {
  const { gh, cfg } = await requirePageSession('/repos');
  const repos = await accessibleRepos(gh);
  const installUrl = `${cfg.githubWebUrl}/apps/${encodeURIComponent(cfg.appSlug)}/installations/new`;
  return (
    <>
      <h1>Repositories</h1>
      <p>Repositories that both you and the Flakeprint app installation can access.</p>
      <RepoList repos={repos} installUrl={installUrl} />
      <p>
        <a href={installUrl}>Add or change repositories</a>
      </p>
      <h2>Your preferences</h2>
      <FixPrefs />
    </>
  );
}
