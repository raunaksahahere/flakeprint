import { requirePageSession } from '@/lib/auth';
import { accessibleRepos } from '@/lib/repos';

export const dynamic = 'force-dynamic';

export default async function ReposPage() {
  const { gh, cfg } = await requirePageSession('/repos');
  const repos = await accessibleRepos(gh);
  const install = `${cfg.githubWebUrl}/apps/${encodeURIComponent(cfg.appSlug)}/installations/new`;
  return (
    <>
      <h1>Repositories</h1>
      <p className="muted">Repositories that both you and the Flakeprint app installation can access.</p>
      {repos.length === 0 ? (
        <div className="panel">
          No repositories yet. <a href={install}>Install the Flakeprint app</a> on a repository you can access, then reload.
        </div>
      ) : (
        <ul className="list" aria-label="repositories">
          {repos.map((r) => (
            <li key={r.fullName}>
              <a href={`/repos/${encodeURIComponent(r.owner)}/${encodeURIComponent(r.name)}`}>{r.fullName}</a>
              <span className="muted">{r.private ? 'private' : 'public'}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="muted"><a href={install}>Add or change repositories</a></p>
    </>
  );
}
