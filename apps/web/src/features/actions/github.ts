import 'server-only';
import { GitHubError } from '@/lib/github';
import type { GitHubClient, Repo } from '@/lib/github';
import { FIX_LABEL, STRESS_WORKFLOW } from './fix';

const enc = encodeURIComponent;
export const repoApi = (owner: string, repo: string) => `/repos/${enc(owner)}/${enc(repo)}`;

/** The signed-in user's access to a repository, from their own token. */
export async function repoAccess(gh: GitHubClient, owner: string, repo: string): Promise<{ push: boolean; defaultBranch: string }> {
  const r = await gh.request<Repo & { permissions?: { push?: boolean } }>(repoApi(owner, repo));
  return { push: r.permissions?.push === true, defaultBranch: r.default_branch };
}

/** Only http(s) links are rendered. */
export function safeHref(url: unknown): string | undefined {
  return typeof url === 'string' && /^https?:\/\//.test(url) ? url : undefined;
}

/** A user-facing message for a failed GitHub write, naming the app permission it needs. */
export function writeError(e: unknown, permission: string, what: string): string {
  if (e instanceof GitHubError) {
    if (e.status === 403 && /rate limit/i.test(e.message)) return e.message;
    if (e.status === 403 || e.status === 404) return `Could not ${what}: the Flakeprint GitHub App needs ${permission}: Read & write — ask the repo owner to approve the updated permissions. (GitHub ${e.status})`;
    return `Could not ${what}: ${e.message}`;
  }
  return `Could not ${what}: ${(e as Error).message}`;
}

export interface FixItem {
  number: number;
  title: string;
  html_url: string;
  state: 'open' | 'closed';
  draft?: boolean;
  body?: string | null;
  user: { login: string } | null;
  created_at: string;
  pull_request?: { merged_at?: string | null };
}

/** Issues and PRs labelled flakeprint-fix, newest first (the issues API returns both). */
export async function listFixItems(gh: GitHubClient, owner: string, repo: string, max = 50): Promise<FixItem[]> {
  const perPage = Math.min(100, max);
  const out: FixItem[] = [];
  for (let page = 1; out.length < max; page++) {
    const items = await gh.request<FixItem[]>(`${repoApi(owner, repo)}/issues?labels=${FIX_LABEL}&state=all&sort=created&direction=desc&per_page=${perPage}&page=${page}`, { cache: false });
    out.push(...items);
    if (items.length < perPage) break;
  }
  return out.slice(0, max);
}

export interface StressRun {
  id: number;
  html_url: string;
  status: string | null;
  conclusion: string | null;
  head_branch: string | null;
  created_at: string;
  triggering_actor?: { login: string } | null;
  actor?: { login: string } | null;
}

/** Latest runs of the stress workflow, or undefined when the repository has none. */
export async function listStressRuns(gh: GitHubClient, owner: string, repo: string): Promise<StressRun[] | undefined> {
  try {
    const b = await gh.request<{ workflow_runs: StressRun[] }>(`${repoApi(owner, repo)}/actions/workflows/${STRESS_WORKFLOW}/runs?per_page=20`);
    return b.workflow_runs ?? [];
  } catch (e) {
    if (e instanceof GitHubError && e.status === 404) return undefined;
    throw e;
  }
}
