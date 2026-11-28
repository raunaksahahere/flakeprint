import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { applyPolicy, badgeJson, buildTestStats, entryStatus, ownersFor, parseCodeowners, parseQuarantine, recoveryVerified, renderDigest, repoOverview, testHealth } from '@flakeprint/core';
import type { AttemptShard, Notification, NotifyPolicy } from '@flakeprint/core';
import type { Api } from './api.ts';
import { acknowledged, issueTestHash, listFlakeIssues } from './issues.ts';

export async function workspaceOwners(ws: string): Promise<(file: string) => string[]> {
  for (const p of ['.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS']) {
    try {
      const rules = parseCodeowners(await readFile(join(ws, p), 'utf8'));
      return (f) => (f ? ownersFor(rules, f) : []);
    } catch {
      // try next
    }
  }
  return () => [];
}

export interface DigestResult {
  markdown: string;
  badge: ReturnType<typeof badgeJson>;
  closed: number[];
  overdue: number[];
  issue?: { number: number; url: string };
  notifications: Notification[];
}

/**
 * Weekly digest: close issues whose tests verifiably recovered, mark overdue ones, publish one digest
 * issue (closing the previous one), and compute the README badge and escalation notifications.
 */
export async function runDigest(o: { api?: Api; repo: string; workspace: string; shards: AttemptShard[]; slaDays: number; recoveryRuns: number; now?: Date; dashboardUrl?: string; dryRun: boolean; policy: NotifyPolicy; quarantineFile: string }): Promise<DigestResult> {
  const now = o.now ?? new Date();
  const stats = buildTestStats(o.shards, { now });
  const health = new Map(stats.map((s) => [s.idHash, testHealth(s, 14, now.getTime())]));
  const owners = await workspaceOwners(o.workspace);
  const issues = o.api ? await listFlakeIssues(o.api, o.repo, 'open') : [];
  const closed: number[] = [];
  const overdue: number[] = [];
  const notifications: Notification[] = [];
  for (const i of issues) {
    const s = stats.find((x) => x.idHash === issueTestHash(i));
    if (s && recoveryVerified(s, o.recoveryRuns).verified && o.api && !o.dryRun) {
      await o.api.request('POST', `/repos/${o.repo}/issues/${i.number}/comments`, { body: `Recovered: ${recoveryVerified(s, o.recoveryRuns).reason}. Closing; Flakeprint reopens it if the test flakes again.` });
      await o.api.request('PATCH', `/repos/${o.repo}/issues/${i.number}`, { state: 'closed', state_reason: 'completed' });
      closed.push(i.number);
      continue;
    }
    if (now.getTime() - Date.parse(i.created_at) > o.slaDays * 86_400_000) {
      overdue.push(i.number);
      if (o.api && !o.dryRun) await o.api.request('POST', `/repos/${o.repo}/issues/${i.number}/labels`, { labels: ['flakeprint:overdue'] }).catch(() => undefined);
      notifications.push({ event: 'escalation', key: `escalation:${i.number}:${now.toISOString().slice(0, 10)}`, title: `Flaky test open for more than ${o.slaDays} days: #${i.number}`, text: i.title, url: i.html_url, severity: acknowledged(i) ? 'warning' : 'critical' });
    }
  }
  try {
    const q = parseQuarantine(await readFile(join(o.workspace, o.quarantineFile), 'utf8')).config;
    for (const e of q.entries) {
      const st = entryStatus(e, now);
      if (st !== 'active') notifications.push({ event: 'quarantine-expiry', key: `quarantine:${e.test}:${e.expires}:${st}`, title: `Quarantine ${st}: ${e.test.split('::').pop()}`, text: `Expires ${e.expires}. Owner ${e.owner}. Re-review or remove the entry.`, severity: st === 'escalated' ? 'critical' : 'warning' });
    }
  } catch {
    // no quarantine file
  }
  const from = new Date(now.getTime() - 7 * 86_400_000).toISOString();
  const open = issues.filter((i) => !closed.includes(i.number));
  const markdown = renderDigest({
    repo: o.repo, from, to: now.toISOString(), stats, health: (s) => health.get(s.idHash) ?? 'healthy', owners, slaDays: o.slaDays,
    issues: open.map((i) => ({ number: i.number, title: i.title, url: i.html_url, createdAt: i.created_at, assignees: (i.assignees ?? []).map((a) => a.login), acknowledged: acknowledged(i), ...(issueTestHash(i) ? { idHash: issueTestHash(i)! } : {}) })),
    ...(o.dashboardUrl ? { dashboardUrl: o.dashboardUrl } : {}),
  });
  const ov = repoOverview(o.shards, stats, { now });
  const r: DigestResult = { markdown, badge: badgeJson(ov.flaky, ov.tracked), closed, overdue, notifications: applyPolicy(notifications, o.policy) };
  if (o.api && !o.dryRun) {
    const prev = await o.api.request<Array<{ number: number; body?: string; pull_request?: unknown }>>('GET', `/repos/${o.repo}/issues?labels=flakeprint-digest&state=open&per_page=20`);
    const created = await o.api.request<{ number: number; html_url: string }>('POST', `/repos/${o.repo}/issues`, { title: `Flakeprint weekly digest ${now.toISOString().slice(0, 10)}`, body: markdown, labels: ['flakeprint-digest'] });
    for (const p of prev.filter((x) => !x.pull_request && x.body?.includes('<!-- flakeprint:digest -->'))) await o.api.request('PATCH', `/repos/${o.repo}/issues/${p.number}`, { state: 'closed' });
    r.issue = { number: created.number, url: created.html_url };
  }
  return r;
}
