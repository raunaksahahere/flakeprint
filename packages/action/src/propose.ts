import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { QUARANTINE_FILE, buildTestStats, ownersFor, parseCodeowners, parseQuarantine, proposeEntries, renderQuarantine } from '@flakeprint/core';
import type { AttemptShard, QuarantineEntry } from '@flakeprint/core';
import { Api, ApiError } from './api.ts';

const BRANCH = 'flakeprint/quarantine-proposal';

async function readOptional(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return undefined;
  }
}

export interface ProposalResult {
  proposed: QuarantineEntry[];
  pr?: { number: number; url: string; action: 'created' | 'updated' };
}

/**
 * Compute quarantine candidates from history and open (or refresh) one pull request that adds them.
 * The bot only proposes; a human reviews and merges. Tests with a single failure are never proposed.
 */
export async function proposeQuarantine(o: { api: Api; repo: string; workspace: string; shards: AttemptShard[]; file?: string; minFlipCommits: number; days: number; dashboardUrl?: string; dryRun: boolean; log: (m: string) => void }): Promise<ProposalResult> {
  const file = o.file || QUARANTINE_FILE;
  const existingText = await readOptional(join(o.workspace, file));
  const parsed = parseQuarantine(existingText ?? '');
  let co: string | undefined;
  for (const p of ['.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS']) if ((co = await readOptional(join(o.workspace, p))) !== undefined) break;
  const rules = co ? parseCodeowners(co) : [];
  const stats = buildTestStats(o.shards);
  const proposed = proposeEntries(stats, parsed.config, { minFlipCommits: o.minFlipCommits, days: o.days, owners: (f) => ownersFor(rules, f), ...(o.dashboardUrl ? { evidenceBase: o.dashboardUrl } : {}) });
  if (!proposed.length || o.dryRun) return { proposed };

  const content = renderQuarantine({ ...parsed.config, entries: [...parsed.config.entries, ...proposed] });
  const repo = await o.api.request<{ default_branch: string }>('GET', `/repos/${o.repo}`);
  const base = repo.default_branch;
  const head = await o.api.request<{ object: { sha: string } }>('GET', `/repos/${o.repo}/git/ref/heads/${encodeURIComponent(base)}`);
  try {
    await o.api.request('GET', `/repos/${o.repo}/git/ref/heads/${BRANCH}`);
    await o.api.request('PATCH', `/repos/${o.repo}/git/refs/heads/${BRANCH}`, { sha: head.object.sha, force: true });
  } catch (e) {
    if (!(e instanceof ApiError) || e.status !== 404) throw e;
    await o.api.request('POST', `/repos/${o.repo}/git/refs`, { ref: `refs/heads/${BRANCH}`, sha: head.object.sha });
  }
  let sha: string | undefined;
  try {
    sha = (await o.api.request<{ sha: string }>('GET', `/repos/${o.repo}/contents/${file}?ref=${encodeURIComponent(BRANCH)}`)).sha;
  } catch (e) {
    if (!(e instanceof ApiError) || e.status !== 404) throw e;
  }
  await o.api.request('PUT', `/repos/${o.repo}/contents/${file}`, {
    message: `flakeprint: propose quarantine for ${proposed.length} flaky test(s)`,
    content: Buffer.from(content, 'utf8').toString('base64'),
    branch: BRANCH,
    ...(sha ? { sha } : {}),
  });
  const body = [
    'Flakeprint proposes quarantining these tests. Each one failed **and** passed on the same commit with identical settings on several commits — never a single failure.',
    '',
    'Quarantined tests keep running and keep their results. Entries expire automatically and need re-review. Please set a real **owner** and **approver** before merging.',
    '',
    '| Test | Reason | Owner | Expires |',
    '|---|---|---|---|',
    ...proposed.map((e) => `| \`${e.test.replace(/`/g, "'").replace(/\|/g, '\\|')}\` | ${e.reason.replace(/\|/g, '\\|')} | ${e.owner} | ${e.expires} |`),
  ].join('\n');
  const owner = o.repo.split('/')[0]!;
  const open = await o.api.request<Array<{ number: number; html_url: string }>>('GET', `/repos/${o.repo}/pulls?state=open&head=${encodeURIComponent(`${owner}:${BRANCH}`)}`);
  if (open[0]) {
    await o.api.request('PATCH', `/repos/${o.repo}/pulls/${open[0].number}`, { body });
    return { proposed, pr: { number: open[0].number, url: open[0].html_url, action: 'updated' } };
  }
  const pr = await o.api.request<{ number: number; html_url: string }>('POST', `/repos/${o.repo}/pulls`, { title: `Flakeprint: quarantine ${proposed.length} flaky test(s)`, head: BRANCH, base, body, draft: false });
  o.log(`Opened quarantine proposal #${pr.number}`);
  return { proposed, pr: { number: pr.number, url: pr.html_url, action: 'created' } };
}
