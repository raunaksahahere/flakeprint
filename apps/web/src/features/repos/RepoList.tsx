import { Panel } from '@/components/ui';
import type { AccessibleRepo } from './repos';

/** Repositories available to both the user and the app installation. */
export function RepoList({ repos, installUrl }: { repos: AccessibleRepo[]; installUrl: string }) {
  if (repos.length === 0) {
    return (
      <Panel>
        No repositories yet. <a href={installUrl}>Install the Flakeprint app</a> on a repository you can access, then reload.
      </Panel>
    );
  }
  return (
    <ul aria-label="repositories">
      {repos.map((r) => (
        <li key={r.fullName}>
          <a href={`/repos/${encodeURIComponent(r.owner)}/${encodeURIComponent(r.name)}`}>{r.fullName}</a> ({r.private ? 'private' : 'public'})
        </li>
      ))}
    </ul>
  );
}
