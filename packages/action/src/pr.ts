import { COMMENT_MARKER } from '@flakeprint/core';
import type { StatusDecision } from '@flakeprint/core';
import type { Api } from './api.ts';

interface IssueComment {
  id: number;
  body?: string;
  user?: { type?: string; login?: string } | null;
}

/**
 * Create or update Flakeprint's one comment on a pull request. Finds the existing comment by its
 * hidden marker, so re-runs and other jobs edit it in place instead of posting again.
 */
export async function upsertStickyComment(api: Api, repo: string, prNumber: number, body: string, onlyIfExists = false): Promise<{ action: 'created' | 'updated' | 'unchanged' | 'skipped'; id?: number }> {
  if (!body.startsWith(COMMENT_MARKER)) throw new Error('comment body must start with the Flakeprint marker');
  let existing: IssueComment | undefined;
  for (let page = 1; page <= 10 && !existing; page++) {
    const list = await api.request<IssueComment[]>('GET', `/repos/${repo}/issues/${prNumber}/comments?per_page=100&page=${page}`);
    existing = list.find((c) => c.body?.startsWith(COMMENT_MARKER));
    if (list.length < 100) break;
  }
  if (existing) {
    if (existing.body === body) return { action: 'unchanged', id: existing.id };
    await api.request('PATCH', `/repos/${repo}/issues/comments/${existing.id}`, { body });
    return { action: 'updated', id: existing.id };
  }
  if (onlyIfExists) return { action: 'skipped' };
  const created = await api.request<IssueComment>('POST', `/repos/${repo}/issues/${prNumber}/comments`, { body });
  return { action: 'created', id: created.id };
}

/** Post the Flakeprint commit status (context `flakeprint`). */
export async function setCommitStatus(api: Api, repo: string, sha: string, d: StatusDecision, targetUrl: string, context = 'flakeprint'): Promise<void> {
  await api.request('POST', `/repos/${repo}/statuses/${sha}`, {
    state: d.state,
    description: d.description.slice(0, 140),
    target_url: targetUrl,
    context,
  });
}
