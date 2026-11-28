import type { TestStats } from '@flakeprint/core';

export interface TicketResult {
  provider: 'jira' | 'linear';
  key: string;
  url: string;
}

function body(s: TestStats, repo: string, dashboardUrl?: string): { title: string; text: string } {
  const title = `Flaky test: ${s.name}`.slice(0, 250);
  const text = [
    `${s.name} failed and passed on the same commit with identical settings (${repo}).`,
    '',
    `Test ID: ${s.testId}`,
    `File: ${s.file || '-'}`,
    `Flake rate: ${s.flakeRate.explanation}`,
    `CI impact: ${s.impact.blockedAttempts} blocked attempt(s), ${s.impact.ciMinutesLost} CI minutes re-run`,
    `Fingerprints: ${s.fingerprints.map((f) => f.fingerprint).join(', ') || '-'}`,
    s.lastFailure ? `Last failure: ${s.lastFailure.links.attempt}` : '',
    dashboardUrl ? `Dashboard: ${dashboardUrl}/repos/${repo}/tests/${s.idHash}` : '',
    '',
    'Created by Flakeprint from same-commit evidence.',
  ].filter((x) => x !== '').join('\n');
  return { title, text };
}

/** Jira Cloud REST v3 (JIRA_BASE_URL, JIRA_EMAIL, JIRA_API_TOKEN, JIRA_PROJECT_KEY). */
export async function createJira(env: Record<string, string | undefined>, s: TestStats, repo: string, f: typeof fetch = fetch): Promise<TicketResult> {
  const need = ['JIRA_BASE_URL', 'JIRA_EMAIL', 'JIRA_API_TOKEN', 'JIRA_PROJECT_KEY'].filter((k) => !env[k]);
  if (need.length) throw new Error(`Jira is not configured (missing ${need.join(', ')})`);
  const b = body(s, repo, env.APP_URL);
  const res = await f(`${env.JIRA_BASE_URL!.replace(/\/$/, '')}/rest/api/3/issue`, {
    method: 'POST',
    headers: { authorization: `Basic ${Buffer.from(`${env.JIRA_EMAIL}:${env.JIRA_API_TOKEN}`).toString('base64')}`, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      fields: {
        project: { key: env.JIRA_PROJECT_KEY },
        issuetype: { name: env.JIRA_ISSUE_TYPE ?? 'Bug' },
        summary: b.title,
        labels: ['flakeprint', 'flaky-test'],
        description: { type: 'doc', version: 1, content: b.text.split('\n').map((line) => ({ type: 'paragraph', content: line ? [{ type: 'text', text: line }] : [] })) },
      },
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Jira ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const j = (await res.json()) as { key: string };
  return { provider: 'jira', key: j.key, url: `${env.JIRA_BASE_URL!.replace(/\/$/, '')}/browse/${j.key}` };
}

/** Linear GraphQL (LINEAR_API_KEY, LINEAR_TEAM_ID). */
export async function createLinear(env: Record<string, string | undefined>, s: TestStats, repo: string, f: typeof fetch = fetch): Promise<TicketResult> {
  if (!env.LINEAR_API_KEY || !env.LINEAR_TEAM_ID) throw new Error('Linear is not configured (LINEAR_API_KEY, LINEAR_TEAM_ID)');
  const b = body(s, repo, env.APP_URL);
  const res = await f('https://api.linear.app/graphql', {
    method: 'POST',
    headers: { authorization: env.LINEAR_API_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ query: 'mutation($i: IssueCreateInput!) { issueCreate(input: $i) { success issue { identifier url } } }', variables: { i: { teamId: env.LINEAR_TEAM_ID, title: b.title, description: b.text } } }),
    signal: AbortSignal.timeout(15_000),
  });
  const j = (await res.json()) as { data?: { issueCreate?: { success: boolean; issue?: { identifier: string; url: string } } }; errors?: Array<{ message: string }> };
  const issue = j.data?.issueCreate?.issue;
  if (!res.ok || !issue) throw new Error(`Linear: ${j.errors?.map((e) => e.message).join('; ') ?? res.status}`);
  return { provider: 'linear', key: issue.identifier, url: issue.url };
}
