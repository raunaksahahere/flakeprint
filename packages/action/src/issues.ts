import { issueBody } from '@flakeprint/core';
import type { Finding } from '@flakeprint/core';
import { Api, ApiError } from './api.ts';

export interface FlakeIssue {
  number: number;
  title: string;
  html_url: string;
  body?: string | null;
  created_at: string;
  assignees?: Array<{ login: string }>;
  labels?: Array<{ name: string } | string>;
  comments?: number;
  pull_request?: unknown;
}

const LABEL = 'flakeprint';
const MARK = /<!-- flakeprint:test:([0-9a-f]+) -->/;

export function issueTestHash(i: Pick<FlakeIssue, 'body'>): string | undefined {
  return MARK.exec(i.body ?? '')?.[1];
}

export async function listFlakeIssues(api: Api, repo: string, state: 'open' | 'all' = 'open'): Promise<FlakeIssue[]> {
  const out: FlakeIssue[] = [];
  for (let page = 1; page <= 10; page++) {
    const list = await api.request<FlakeIssue[]>('GET', `/repos/${repo}/issues?labels=${LABEL}&state=${state}&per_page=100&page=${page}`);
    out.push(...list.filter((i) => !i.pull_request));
    if (list.length < 100) break;
  }
  return out;
}

export function acknowledged(i: FlakeIssue): boolean {
  const labels = (i.labels ?? []).map((l) => (typeof l === 'string' ? l : l.name));
  return (i.assignees?.length ?? 0) > 0 || labels.includes('flakeprint:ack') || (i.comments ?? 0) > 1;
}

/**
 * One issue per confirmed flaky test. New evidence on a new commit is added as a comment; an issue
 * closed earlier is reopened when the test flakes again.
 */
export async function syncFlakeIssues(o: { api: Api; repo: string; findings: Finding[]; owners: (file: string) => string[]; assignOwners: boolean; dashboardUrl?: string; labels?: string[]; projectItem?: (issueNodeId: string) => Promise<void> }): Promise<Array<{ number: number; action: 'created' | 'commented' | 'reopened' | 'unchanged' }>> {
  const flaky = o.findings.filter((f) => f.state === 'confirmed-flaky');
  if (!flaky.length) return [];
  await o.api.request('POST', `/repos/${o.repo}/labels`, { name: LABEL, color: 'f29513', description: 'Flaky test tracked by Flakeprint' }).catch((e) => {
    if (!(e instanceof ApiError) || e.status !== 422) throw e; // 422 = already exists
  });
  const existing = await listFlakeIssues(o.api, o.repo, 'all');
  const byHash = new Map<string, FlakeIssue>();
  for (const i of existing.sort((a, b) => a.number - b.number)) {
    const h = issueTestHash(i);
    if (h) byHash.set(h, i);
  }
  const out: Array<{ number: number; action: 'created' | 'commented' | 'reopened' | 'unchanged' }> = [];
  for (const f of flaky) {
    const owners = o.owners(f.file);
    const cur = byHash.get(f.idHash);
    if (!cur) {
      const users = o.assignOwners ? owners.filter((x) => !x.includes('/')).map((x) => x.replace(/^@/, '')).slice(0, 5) : [];
      const created = await o.api.request<FlakeIssue & { node_id: string }>('POST', `/repos/${o.repo}/issues`, {
        title: `Flaky test: ${f.name.slice(0, 200)}`,
        body: issueBody(f, owners, o.dashboardUrl),
        labels: [LABEL, ...(o.labels ?? [])],
        ...(users.length ? { assignees: users } : {}),
      });
      if (o.projectItem) await o.projectItem(created.node_id).catch(() => undefined);
      out.push({ number: created.number, action: 'created' });
      continue;
    }
    const comments = await o.api.request<Array<{ body?: string }>>('GET', `/repos/${o.repo}/issues/${cur.number}/comments?per_page=100`);
    const marker = `<!-- flakeprint:evidence:${f.sha}:${f.settingsKey} -->`;
    if (comments.some((c) => c.body?.includes(marker)) || (cur.body ?? '').includes(`commit \`${f.sha.slice(0, 7)}\``)) {
      out.push({ number: cur.number, action: 'unchanged' });
      continue;
    }
    const reopened = (cur as { state?: string }).state === 'closed';
    if (reopened) await o.api.request('PATCH', `/repos/${o.repo}/issues/${cur.number}`, { state: 'open' });
    await o.api.request('POST', `/repos/${o.repo}/issues/${cur.number}/comments`, {
      body: `${marker}\n${reopened ? 'Flaky again after being closed. ' : ''}Flaked again on \`${f.sha.slice(0, 7)}\` (${f.pattern}): ${f.evidence.filter((e) => e.sha === f.sha).map((e) => `[${e.outcome} #${e.runAttempt}](${e.links.job ?? e.links.attempt})`).join(' · ')}${f.fingerprintChanged ? '\n\n⚠️ The error fingerprint changed.' : ''}`,
    });
    out.push({ number: cur.number, action: reopened ? 'reopened' : 'commented' });
  }
  return out;
}

/** Add an issue to a GitHub Project (v2) by URL, e.g. https://github.com/orgs/acme/projects/3. */
export function projectAdder(api: Api, projectUrl: string): ((issueNodeId: string) => Promise<void>) | undefined {
  const m = /github\.com\/(orgs|users)\/([^/]+)\/projects\/(\d+)/.exec(projectUrl);
  if (!m) return undefined;
  let projectId: string | undefined;
  return async (issueNodeId) => {
    if (!projectId) {
      const field = m[1] === 'orgs' ? 'organization' : 'user';
      const r = await api.request<{ data?: Record<string, { projectV2?: { id: string } }> }>('POST', '/graphql', { query: `query($l:String!,$n:Int!){ ${field}(login:$l){ projectV2(number:$n){ id } } }`, variables: { l: m[2], n: Number(m[3]) } });
      projectId = r.data?.[field]?.projectV2?.id;
      if (!projectId) throw new Error('project not found');
    }
    await api.request('POST', '/graphql', { query: 'mutation($p:ID!,$c:ID!){ addProjectV2ItemById(input:{projectId:$p,contentId:$c}){ item { id } } }', variables: { p: projectId, c: issueNodeId } });
  };
}
