import type { GitHubClient, Repo } from '@/lib/github';

export interface AccessibleRepo {
  fullName: string;
  owner: string;
  name: string;
  private: boolean;
  htmlUrl: string;
  installationId: number;
  pushedAt?: string | undefined;
}

/**
 * Repositories available to BOTH the app installation and the signed-in user. With a
 * user-to-server token, `/user/installations/{id}/repositories` already returns exactly that
 * intersection; we union it across the user's installations and de-duplicate.
 */
export async function accessibleRepos(gh: GitHubClient): Promise<AccessibleRepo[]> {
  const installations = await gh.listInstallations();
  const byName = new Map<string, AccessibleRepo>();
  for (const inst of installations) {
    const repos: Repo[] = await gh.listInstallationRepos(inst.id);
    for (const r of repos) {
      const k = r.full_name.toLowerCase();
      if (!byName.has(k)) {
        byName.set(k, { fullName: r.full_name, owner: r.owner.login, name: r.name, private: r.private, htmlUrl: r.html_url, installationId: inst.id, pushedAt: r.pushed_at ?? r.updated_at ?? undefined });
      }
    }
  }
  return [...byName.values()].sort((a, b) => a.fullName.localeCompare(b.fullName));
}

/** Throws NotAccessible unless owner/repo is in the installation ∩ user set. */
export class NotAccessible extends Error {
  override name = 'NotAccessible';
}

export async function requireRepo(gh: GitHubClient, owner: string, repo: string): Promise<AccessibleRepo> {
  const all = await accessibleRepos(gh);
  const hit = all.find((r) => r.fullName.toLowerCase() === `${owner}/${repo}`.toLowerCase());
  if (!hit) throw new NotAccessible(`${owner}/${repo} is not available to both you and the Flakeprint app installation`);
  return hit;
}
