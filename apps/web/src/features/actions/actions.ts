'use server';
import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { evidenceFacts } from '@flakeprint/core';
import { currentSession } from '@/features/auth/guard';
import { cookieOptions, tokenState } from '@/features/auth/session';
import { backendConfig, postBackend } from '@/features/history/backend';
import { loadRepoHistory } from '@/features/history/load';
import { getConfig } from '@/lib/config';
import type { AppConfig } from '@/lib/config';
import { GitHubClient, GitHubError } from '@/lib/github';
import type { WorkflowRun } from '@/lib/github';
import type { ActionResult } from './ActionForm';
import { FIX_LABEL, PREFS_COOKIE, STRESS_WORKFLOW, applyEdits, issueBody, marker, parseFixLimit, prBody, readFixLimit, safeRepoPath, unsuitable, validRef } from './fix';
import type { AiFix } from './fix';
import { findSetupPr, listFixItems, readSetupInputs, repoAccess, repoApi, safeHref, writeError } from './github';
import { SETUP_BRANCH, planSetup, setupPrBody } from './setupPlan';

const NAME = /^[A-Za-z0-9_.-]{1,100}$/;
const enc = encodeURIComponent;
const fail = (message: string): ActionResult => ({ ok: false, message });

interface Writer {
  gh: GitHubClient;
  cfg: AppConfig;
  owner: string;
  repo: string;
  login: string;
  defaultBranch: string;
}

/** Every action re-checks the session and the user's push permission; a rendered button proves nothing. */
async function asWriter(fd: FormData, fn: (w: Writer) => Promise<ActionResult>): Promise<ActionResult> {
  try {
    const owner = String(fd.get('owner') ?? '');
    const repo = String(fd.get('repo') ?? '');
    if (!NAME.test(owner) || !NAME.test(repo)) return fail('Invalid repository.');
    const cfg = getConfig();
    const session = await currentSession(cfg);
    if (!session) return fail('Sign in first.');
    if (tokenState(session) !== 'ok') return fail('Your GitHub sign-in expired. Reload the page and try again.');
    const gh = new GitHubClient(session.token.accessToken, cfg.githubApiUrl);
    let access;
    try {
      access = await repoAccess(gh, owner, repo);
    } catch (e) {
      if (e instanceof GitHubError && e.status === 404) return fail(`${owner}/${repo} is not available to both you and the Flakeprint app.`);
      throw e;
    }
    if (!access.push) return fail(`You need write access to ${owner}/${repo} to run actions.`);
    return await fn({ gh, cfg, owner, repo, login: session.user.login, defaultBranch: access.defaultBranch });
  } catch (e) {
    return fail(`Something went wrong: ${(e as Error).message}`);
  }
}

export async function syncRepo(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return asWriter(fd, async ({ owner, repo }) => {
    const b = backendConfig();
    if (!b) return fail('Sync needs FLAKEPRINT_BACKEND_URL.');
    const r = await postBackend<{ job?: number }>(b, `/api/v1/repos/${enc(owner)}/${enc(repo)}/sync`, {});
    if ('error' in r) return fail(`Sync failed: ${r.error}`);
    return { ok: true, message: `Sync queued for ${owner}/${repo} (job ${r.job ?? '?'}): the backend re-reads the data branch.` };
  });
}

export async function runStress(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return asWriter(fd, async ({ gh, cfg, owner, repo }) => {
    const runs = Number(fd.get('runs'));
    const ref = String(fd.get('ref') ?? '').trim();
    if (!Number.isInteger(runs) || runs < 1 || runs > 10) return fail('Runs must be a whole number from 1 to 10.');
    if (!validRef(ref)) return fail('Invalid ref: use a branch or tag name.');
    try {
      // Same inputs the backend dispatches with; command/directory/results stay as configured in the workflow.
      await gh.send('POST', `${repoApi(owner, repo)}/actions/workflows/${STRESS_WORKFLOW}/dispatches`, { ref, inputs: { runs: String(runs) } });
    } catch (e) {
      if (e instanceof GitHubError && e.status === 404) return fail(`No ${STRESS_WORKFLOW} workflow with workflow_dispatch on ${ref}, or the Flakeprint GitHub App needs Actions: Read & write — ask the repo owner to approve the updated permissions.`);
      if (e instanceof GitHubError && e.status === 422) return fail(`GitHub rejected the dispatch: ${e.message}`);
      return fail(writeError(e, 'Actions', 'dispatch the stress workflow'));
    }
    revalidatePath(`/repos/${owner}/${repo}/runs`);
    return { ok: true, message: `Dispatched ${STRESS_WORKFLOW} on ${ref} with ${runs} run(s). It can take a few seconds to appear.`, url: `${cfg.githubWebUrl}/${enc(owner)}/${enc(repo)}/actions/workflows/${STRESS_WORKFLOW}` };
  });
}

/**
 * Re-run a finished workflow run (only its failed jobs, or all jobs). GitHub creates the next
 * attempt of the same run on the same commit, which Flakeprint then compares with the earlier
 * attempts: that is what turns a FAIL into a confirmed flake or a broken test.
 */
export async function rerunTests(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return asWriter(fd, async ({ gh, owner, repo }) => {
    const runId = String(fd.get('runId') ?? '');
    const mode = String(fd.get('mode') ?? '');
    if (!/^\d{1,20}$/.test(runId)) return fail('Invalid workflow run.');
    if (mode !== 'failed' && mode !== 'all') return fail('Choose failed jobs or all jobs.');
    const api = `${repoApi(owner, repo)}/actions/runs/${runId}`;
    let run: WorkflowRun;
    try {
      run = await gh.request<WorkflowRun>(api, { cache: false });
    } catch (e) {
      return fail(e instanceof GitHubError && e.status === 404 ? `Run ${runId} was not found in ${owner}/${repo}.` : `Could not read run ${runId}: ${(e as Error).message}`);
    }
    const label = `${run.name ?? 'workflow'} #${run.run_number}`;
    if (run.status !== 'completed') return fail(`${label} is still ${run.status ?? 'running'}. Re-run it once it has finished.`);
    if (mode === 'failed' && run.conclusion === 'success') return fail(`${label} has no failed jobs. Use "Re-run all jobs" to run the tests again.`);
    try {
      await gh.send('POST', `${api}/${mode === 'failed' ? 'rerun-failed-jobs' : 'rerun'}`, {});
    } catch (e) {
      if (e instanceof GitHubError && e.status === 403 && /month|too old|retention|cannot be rerun|unable to re-?run/i.test(e.message)) return fail(`GitHub refused to re-run ${label}: ${e.message}`);
      return fail(writeError(e, 'Actions', `re-run ${label}`));
    }
    revalidatePath(`/repos/${owner}/${repo}`);
    const url = safeHref(run.html_url);
    return {
      ok: true,
      message: `Re-run started: ${label} attempt ${run.run_attempt + 1} on the same commit ${run.head_sha.slice(0, 7)} (${mode === 'failed' ? 'failed jobs only' : 'all jobs'}). Flakeprint compares it with the earlier attempts once it records the results.`,
      ...(url ? { url } : {}),
    };
  });
}

/**
 * "Setup Flakeprint": adds the Flakeprint step to the workflow that runs the tests and opens a pull
 * request with the user's account. The plan is made again here from the repository itself, never
 * from the form; nothing is merged. Editing workflow files needs the app's Workflows permission.
 */
export async function setupFlakeprint(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return asWriter(fd, async ({ gh, owner, repo, login, defaultBranch }) => {
    const api = repoApi(owner, repo);
    const open = await findSetupPr(gh, owner, repo);
    if (open) {
      const url = safeHref(open.html_url);
      return { ok: false, message: `A setup pull request is already open: #${open.number}. Review and merge it.`, ...(url ? { url } : {}) };
    }
    const { files, project } = await readSetupInputs(gh, owner, repo, defaultBranch);
    const plan = planSetup(files, project);
    if (!plan.ok) return fail('already' in plan ? `Flakeprint is already set up: ${plan.already} uses it.` : `Flakeprint cannot set this up automatically: ${plan.reason}. Use the manual steps on the setup page.`);
    const file = plan.create ? undefined : files.find((f) => f.path === plan.path);
    if (!plan.create && !file) return fail(`${plan.path} changed while planning; try again.`);

    let branch = SETUP_BRANCH;
    try {
      const head = await gh.request<{ object: { sha: string } }>(`${api}/git/ref/heads/${defaultBranch.split('/').map(enc).join('/')}`, { cache: false });
      try {
        await gh.send('POST', `${api}/git/refs`, { ref: `refs/heads/${branch}`, sha: head.object.sha });
      } catch (e) {
        if (!(e instanceof GitHubError && e.status === 422)) throw e;
        branch += `-${Date.now().toString(36).slice(-6)}`; // a branch from an earlier, closed attempt
        await gh.send('POST', `${api}/git/refs`, { ref: `refs/heads/${branch}`, sha: head.object.sha });
      }
    } catch (e) {
      return fail(writeError(e, 'Contents', 'create the setup branch'));
    }
    try {
      await gh.send('PUT', `${api}/contents/${plan.path.split('/').map(enc).join('/')}`, { message: plan.create ? `ci: add a tests workflow with Flakeprint` : `ci: add Flakeprint to ${plan.path}`, content: Buffer.from(plan.content, 'utf8').toString('base64'), ...(file ? { sha: file.sha } : {}), branch });
    } catch (e) {
      // Don't leave an empty branch behind.
      await gh.send('DELETE', `${api}/git/refs/heads/${branch.split('/').map(enc).join('/')}`, {}).catch(() => undefined);
      return fail(writeError(e, 'Workflows', `${plan.create ? 'create' : 'edit'} ${plan.path}`));
    }
    let pr: { number: number; html_url: string };
    try {
      pr = await gh.send('POST', `${api}/pulls`, { title: plan.create ? 'Add a tests workflow with Flakeprint' : `Add Flakeprint to ${plan.path}`, head: branch, base: defaultBranch, body: setupPrBody(plan, login) });
    } catch (e) {
      return fail(`${writeError(e, 'Pull requests', 'open the pull request')} The change is on branch ${branch}.`);
    }
    revalidatePath(`/repos/${owner}/${repo}`);
    const url = safeHref(pr.html_url);
    return { ok: true, message: `Opened pull request #${pr.number}: ${plan.changes.join('; ')}. Merge it, then run your tests once.`, ...(url ? { url } : {}) };
  });
}

async function ensureLabel(gh: GitHubClient, api: string) {
  try {
    await gh.send('POST', `${api}/labels`, { name: FIX_LABEL, color: 'c5def5', description: 'Fix proposed by Flakeprint' });
  } catch (e) {
    if (!(e instanceof GitHubError && e.status === 422)) throw e; // 422: it already exists
  }
}

async function openIssue(gh: GitHubClient, api: string, name: string, body: string, why: string): Promise<ActionResult> {
  try {
    await ensureLabel(gh, api);
  } catch (e) {
    return fail(writeError(e, 'Issues', `create the ${FIX_LABEL} label`));
  }
  try {
    const i = await gh.send<{ number: number; html_url: string }>('POST', `${api}/issues`, { title: `Flakeprint: fix needed for ${name}`.slice(0, 250), body, labels: [FIX_LABEL] });
    const url = safeHref(i.html_url);
    return { ok: true, message: `Opened issue #${i.number} instead of a PR because ${why}.`, ...(url ? { url } : {}) };
  } catch (e) {
    return fail(writeError(e, 'Issues', 'open an issue'));
  }
}

export async function proposeFix(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return asWriter(fd, async ({ gh, cfg, owner, repo, login, defaultBranch }) => {
    const idHash = String(fd.get('idHash') ?? '');
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(idHash)) return fail('Invalid test.');
    const b = backendConfig();
    if (!b) return fail('Propose fix needs FLAKEPRINT_BACKEND_URL.');
    // Facts come from the recorded history, never from the form.
    const h = await loadRepoHistory(gh, owner, repo, cfg.dataBranch);
    const s = h.stats.find((x) => x.idHash === idHash);
    if (!s) return fail('This test has no recorded history.');
    const facts = evidenceFacts(s, h.health.get(s.idHash) ?? 'healthy');
    const path = safeRepoPath(facts.test.file);
    if (!path) return fail(facts.test.file ? 'The recorded file path is not a safe repository-relative path.' : 'The test report has no file path for this test, so Flakeprint cannot tell which file to change.');

    const api = repoApi(owner, repo);
    // shortcut: lists up to 1000 labelled issues/PRs; repos with more need the search API.
    const existing = await listFixItems(gh, owner, repo, 1000);
    const dup = existing.find((i) => i.body?.includes(marker(idHash)));
    if (dup) {
      const url = safeHref(dup.html_url);
      return { ok: false, message: `Already proposed: #${dup.number} (${dup.pull_request ? 'PR' : 'issue'}, ${dup.state}).`, ...(url ? { url } : {}) };
    }
    const limit = readFixLimit((await cookies()).get(PREFS_COOKIE)?.value);
    // The limit covers all of the user's open fix PRs. Search spans every repo but lags new PRs by
    // seconds, so take the larger of it and this repo's live count.
    const here = existing.filter((i) => i.pull_request && i.state === 'open' && i.user?.login.toLowerCase() === login.toLowerCase()).length;
    const everywhere = await gh
      .request<{ total_count: number }>(`/search/issues?q=${enc(`is:pr is:open label:${FIX_LABEL} author:${login}`)}&per_page=1`, { cache: false })
      .then((r) => r.total_count, () => 0);
    const mine = Math.max(here, everywhere);
    if (mine >= limit) return fail(`You have ${mine} open fix PRs (limit ${limit}). Close or merge some, or raise your limit.`);

    let file: { type?: string; encoding?: string; content?: string; sha: string };
    try {
      file = await gh.request(`${api}/contents/${path.split('/').map(enc).join('/')}?ref=${enc(defaultBranch)}`, { cache: false });
    } catch (e) {
      return fail(e instanceof GitHubError && e.status === 404 ? `${path} was not found on ${defaultBranch}.` : `Could not read ${path}: ${(e as Error).message}`);
    }
    const ctx = { facts, idHash, login, path };
    const content = file.type === 'file' && file.encoding === 'base64' && typeof file.content === 'string' ? Buffer.from(file.content, 'base64').toString('utf8') : undefined;
    const bad = content === undefined ? 'it is not a file the GitHub API returns as text' : unsuitable(content);
    if (content === undefined || bad) return openIssue(gh, api, s.name, issueBody({ ...ctx, why: bad! }), `${path} is not suitable for an automatic edit (${bad})`);

    const ai = await postBackend<{ aiStatus?: string; model?: string; servedBy?: string; fix?: AiFix | null }>(b, '/api/v1/fix', { repo: `${owner}/${repo}`, facts, path, content }, 150_000);
    if ('error' in ai || ai.aiStatus !== 'up' || !ai.fix || typeof ai.fix.summary !== 'string' || typeof ai.fix.rationale !== 'string') {
      return fail(`AI unavailable, try later${'error' in ai ? ` (${ai.error})` : ''}. Nothing was written to GitHub.`);
    }
    const fix: AiFix = { summary: ai.fix.summary, rationale: ai.fix.rationale, edits: ai.fix.edits, confidence: ai.fix.confidence === 'medium' ? 'medium' : 'low' };
    const applied = applyEdits(content, fix.edits);
    if (!applied.ok) return openIssue(gh, api, s.name, issueBody({ ...ctx, why: applied.reason, fix }), `the proposed edits could not be applied (${applied.reason})`);

    try {
      await ensureLabel(gh, api);
    } catch (e) {
      return fail(writeError(e, 'Issues', `create the ${FIX_LABEL} label`));
    }
    let branch = `flakeprint/fix-${idHash}`;
    try {
      const head = await gh.request<{ object: { sha: string } }>(`${api}/git/ref/heads/${defaultBranch.split('/').map(enc).join('/')}`, { cache: false });
      try {
        await gh.send('POST', `${api}/git/refs`, { ref: `refs/heads/${branch}`, sha: head.object.sha });
      } catch (e) {
        if (!(e instanceof GitHubError && e.status === 422)) throw e;
        branch += `-${Date.now().toString(36).slice(-6)}`; // the branch exists already
        await gh.send('POST', `${api}/git/refs`, { ref: `refs/heads/${branch}`, sha: head.object.sha });
      }
      await gh.send('PUT', `${api}/contents/${path.split('/').map(enc).join('/')}`, { message: `Flakeprint: proposed fix for ${s.name}`.slice(0, 250), content: Buffer.from(applied.content, 'utf8').toString('base64'), sha: file.sha, branch });
    } catch (e) {
      return fail(writeError(e, 'Contents', 'create the fix branch and commit'));
    }
    let pr: { number: number; html_url: string };
    try {
      pr = await gh.send('POST', `${api}/pulls`, { title: `Flakeprint: proposed fix for ${s.name}`.slice(0, 250), head: branch, base: defaultBranch, body: prBody({ facts, fix, idHash, login, model: ai.servedBy ?? ai.model }), draft: true });
    } catch (e) {
      return fail(`${writeError(e, 'Pull requests', 'open the pull request')} The change is on branch ${branch}.`);
    }
    const url = safeHref(pr.html_url);
    try {
      await gh.send('POST', `${api}/issues/${pr.number}/labels`, { labels: [FIX_LABEL] });
    } catch (e) {
      return { ok: true, message: `Opened draft PR #${pr.number}, but ${writeError(e, 'Issues', 'label it')}`, ...(url ? { url } : {}) };
    }
    return { ok: true, message: `Opened draft PR #${pr.number}: ${fix.summary}`, ...(url ? { url } : {}) };
  });
}

/** Per-user preference, kept in its own cookie. It only limits this user's own fix PRs. */
export async function savePrefs(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const session = await currentSession().catch(() => undefined);
  if (!session) return fail('Sign in first.');
  const n = parseFixLimit(fd.get('fixPrLimit'));
  if (n === undefined) return fail('Max open fix PRs must be a whole number from 0 to 50.');
  (await cookies()).set(PREFS_COOKIE, String(n), cookieOptions(process.env.NODE_ENV === 'production', 365 * 24 * 3600));
  return { ok: true, message: `Saved: at most ${n} open fix PRs opened by you.` };
}
