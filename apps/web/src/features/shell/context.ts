import 'server-only';
import { currentSession } from '@/features/auth/guard';
import { tokenState } from '@/features/auth/session';
import { accessibleRepos } from '@/features/repos/repos';
import { ConfigError, getConfig } from '@/lib/config';
import { GitHubClient } from '@/lib/github';
import type { RailProject, RailUser } from './LeftRail';

/**
 * What the dashboard shell shows on every page: the signed-in GitHub user and the repositories
 * available to both them and the app installation. Pages still do their own access checks.
 */
export async function shellContext(): Promise<{ user: RailUser | null; projects: RailProject[]; apiHost: string }> {
  let cfg;
  try {
    cfg = getConfig();
  } catch (e) {
    if (e instanceof ConfigError) return { user: null, projects: [], apiHost: 'api.github.com' };
    throw e;
  }
  const apiHost = new URL(cfg.githubApiUrl).host;
  const session = await currentSession(cfg);
  if (!session) return { user: null, projects: [], apiHost };
  const user = { login: session.user.login, name: session.user.name, avatarUrl: session.user.avatarUrl };
  // An access token that needs refreshing is handled by the page (it redirects through /api/auth/refresh).
  if (tokenState(session) !== 'ok') return { user, projects: [], apiHost };
  try {
    const repos = await accessibleRepos(new GitHubClient(session.token.accessToken, cfg.githubApiUrl));
    return { user, projects: repos.map((r) => ({ owner: r.owner, name: r.name, fullName: r.fullName })), apiHost };
  } catch {
    return { user, projects: [], apiHost };
  }
}
