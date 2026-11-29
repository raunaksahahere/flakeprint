import 'server-only';
import { cookies } from 'next/headers';
import { Badge, Panel, Table } from '@/components/ui';
import { backendConfig } from '@/features/history/backend';
import type { GitHubClient, WorkflowRun } from '@/lib/github';
import { ActionForm } from './ActionForm';
import { proposeFix, rerunTests, runStress, savePrefs, setupFlakeprint, syncRepo } from './actions';
import { findSetupPr, readSetupInputs } from './github';
import { planSetup } from './setupPlan';
import { SetupPill } from './SetupPill';
import { MAX_FIX_LINES, PREFS_COOKIE, STRESS_WORKFLOW, readFixLimit, safeRepoPath } from './fix';
import { listFixItems, listStressRuns, repoAccess, safeHref } from './github';

const when = (t: string) => t.slice(0, 16).replace('T', ' ');
const errText = (e: unknown) => (e as Error).message;

function Ext({ href, children }: { href: unknown; children: React.ReactNode }) {
  const h = safeHref(href);
  return h ? <a href={h}>{children}</a> : <>{children}</>;
}

async function access(gh: GitHubClient, owner: string, repo: string) {
  try {
    return await repoAccess(gh, owner, repo);
  } catch (e) {
    return { error: errText(e) };
  }
}

const Hidden = ({ owner, repo }: { owner: string; repo: string }) => (
  <>
    <input type="hidden" name="owner" value={owner} />
    <input type="hidden" name="repo" value={repo} />
  </>
);

/** Sync + Run stress, for users with write access. */
export async function RepoActions({ gh, owner, repo }: { gh: GitHubClient; owner: string; repo: string }) {
  const a = await access(gh, owner, repo);
  if ('error' in a) return <Panel role="alert">Could not check your access to {owner}/{repo}: {a.error}</Panel>;
  if (!a.push) return <p>You need write access to {owner}/{repo} to run actions.</p>;
  return (
    <>
      {backendConfig() ? (
        <ActionForm action={syncRepo} label="Sync" name={`Sync ${owner}/${repo}`}>
          <Hidden owner={owner} repo={repo} />
          Ask the Flakeprint backend to re-read the data branch.
        </ActionForm>
      ) : (
        <p>Sync is unavailable: this dashboard is not connected to a Flakeprint backend (FLAKEPRINT_BACKEND_URL).</p>
      )}
      <ActionForm action={runStress} label="Run stress" name={`Run stress on ${owner}/${repo}`}>
        <Hidden owner={owner} repo={repo} />
        Dispatch <code>{STRESS_WORKFLOW}</code> with your GitHub account:{' '}
        <label>
          Runs <input type="number" name="runs" min={1} max={10} step={1} defaultValue={5} required style={{ width: '4em' }} />
        </label>{' '}
        <label>
          Ref <input type="text" name="ref" defaultValue={a.defaultBranch} required maxLength={100} />
        </label>
      </ActionForm>
    </>
  );
}

/** Stress runs and fix PRs/issues, read with the user's token. Errors are shown, never thrown. */
export async function RepoActivity({ gh, owner, repo }: { gh: GitHubClient; owner: string; repo: string }) {
  const [runs, fixes] = await Promise.all([listStressRuns(gh, owner, repo).catch((e: unknown) => ({ error: errText(e) })), listFixItems(gh, owner, repo).catch((e: unknown) => ({ error: errText(e) }))]);
  return (
    <>
      <h2>Stress runs</h2>
      {runs === undefined ? (
        <p>
          No <code>{STRESS_WORKFLOW}</code> workflow in this repository.
        </p>
      ) : 'error' in runs ? (
        <Panel role="alert">Could not load stress runs: {runs.error}</Panel>
      ) : runs.length ? (
        <Table label="stress runs" head={['Run', 'Status', 'Conclusion', 'Ref', 'Created', 'Triggered by']}>
          {runs.map((r) => (
            <tr key={r.id}>
              <td>
                <Ext href={r.html_url}>{r.id}</Ext>
              </td>
              <td>{r.status ?? '—'}</td>
              <td>{r.conclusion ?? '—'}</td>
              <td>
                <code>{r.head_branch ?? '—'}</code>
              </td>
              <td>{when(r.created_at)}</td>
              <td>{r.triggering_actor?.login ?? r.actor?.login ?? '—'}</td>
            </tr>
          ))}
        </Table>
      ) : (
        <p>No stress runs yet.</p>
      )}
      <h2>Fix PRs and issues</h2>
      {'error' in fixes ? (
        <Panel role="alert">Could not load fix PRs and issues: {fixes.error}</Panel>
      ) : fixes.length ? (
        <Table label="fix PRs and issues" head={['Kind', 'Number', 'Title', 'State', 'Author', 'Created']}>
          {fixes.map((f) => (
            <tr key={f.number}>
              <td>{f.pull_request ? 'PR' : 'issue'}</td>
              <td>
                <Ext href={f.html_url}>#{f.number}</Ext>
              </td>
              <td>{f.title}</td>
              <td>
                {f.pull_request?.merged_at ? 'merged' : f.state}
                {f.draft ? (
                  <>
                    {' '}
                    <Badge>draft</Badge>
                  </>
                ) : null}
              </td>
              <td>{f.user?.login ?? '—'}</td>
              <td>{when(f.created_at)}</td>
            </tr>
          ))}
        </Table>
      ) : (
        <p>No fix PRs or issues labelled flakeprint-fix.</p>
      )}
    </>
  );
}

/** "Propose fix" for one flaky test: a button only, never automatic. */
export async function ProposeFix({ gh, owner, repo, idHash, name, file }: { gh: GitHubClient; owner: string; repo: string; idHash: string; name: string; file: string }) {
  const a = await access(gh, owner, repo);
  if ('error' in a) return <Panel role="alert">Could not check your access to {owner}/{repo}: {a.error}</Panel>;
  if (!a.push) return <p>You need write access to {owner}/{repo} to run actions.</p>;
  if (!backendConfig()) return <p>Propose fix is unavailable: this dashboard is not connected to a Flakeprint backend (FLAKEPRINT_BACKEND_URL).</p>;
  if (!safeRepoPath(file)) return <p>Propose fix is unavailable: the test report has no usable file path for this test.</p>;
  return (
    <ActionForm action={proposeFix} label="Propose fix" name={`Propose fix for ${name}`}>
      <Hidden owner={owner} repo={repo} />
      <input type="hidden" name="idHash" value={idHash} />
      Sends the observed facts and <code>{file}</code> (up to {MAX_FIX_LINES} lines) to the AI backend, then opens a draft PR with your GitHub account, or an issue if the change cannot be applied. Nothing is merged automatically.
    </ActionForm>
  );
}

/**
 * Re-run a finished workflow run on the same commit (failed jobs, or all jobs) with the user's
 * GitHub account. Each re-run is a new attempt that Flakeprint compares with the earlier ones.
 */
export async function RerunTests({ gh, owner, repo, run }: { gh: GitHubClient; owner: string; repo: string; run: Pick<WorkflowRun, 'id' | 'name' | 'run_number' | 'run_attempt' | 'status' | 'conclusion' | 'head_sha'> }) {
  const a = await access(gh, owner, repo);
  if ('error' in a) return <Panel role="alert">Could not check your access to {owner}/{repo}: {a.error}</Panel>;
  if (!a.push) return <p>You need write access to {owner}/{repo} to run actions.</p>;
  const label = `${run.name ?? 'workflow'} #${run.run_number}`;
  if (run.status !== 'completed') {
    return (
      <p>
        {label} is still {run.status ?? 'running'}. Re-running becomes available when it finishes (reload the page).
      </p>
    );
  }
  const fields = (mode: 'failed' | 'all') => (
    <>
      <Hidden owner={owner} repo={repo} />
      <input type="hidden" name="runId" value={String(run.id)} />
      <input type="hidden" name="mode" value={mode} />
    </>
  );
  return (
    <>
      {run.conclusion !== 'success' ? (
        <ActionForm action={rerunTests} label="Re-run failed jobs" name={`Re-run failed jobs of run ${run.id}`}>
          {fields('failed')}
          Run the failed jobs of {label} again on commit <code>{run.head_sha.slice(0, 7)}</code> (attempt {run.run_attempt + 1}). A test that now passes is confirmed flaky; one that fails again is broken.
        </ActionForm>
      ) : null}
      <ActionForm action={rerunTests} label="Re-run all jobs" name={`Re-run all jobs of run ${run.id}`}>
        {fields('all')}
        Run every job of {label} again on the same commit, as attempt {run.run_attempt + 1}.
      </ActionForm>
    </>
  );
}

export type SetupStatus =
  | { kind: 'error'; message: string }
  | { kind: 'pr'; number: number; url: string }
  | { kind: 'done'; path: string }
  | { kind: 'manual'; reason: string }
  | { kind: 'no-push' }
  | { kind: 'ready'; plan: Extract<ReturnType<typeof planSetup>, { ok: true }> };

/** Where a repository stands for "Setup Flakeprint". The action plans again on the server. */
export async function setupStatus(gh: GitHubClient, owner: string, repo: string): Promise<SetupStatus> {
  const a = await access(gh, owner, repo);
  if ('error' in a) return { kind: 'error', message: `Could not check your access to ${owner}/${repo}: ${a.error}` };
  let pr, plan;
  try {
    [pr, plan] = await Promise.all([findSetupPr(gh, owner, repo), readSetupInputs(gh, owner, repo, a.defaultBranch).then((i) => planSetup(i.files, i.project))]);
  } catch (e) {
    return { kind: 'error', message: `Could not read the workflows of ${owner}/${repo}: ${(e as Error).message}` };
  }
  if (pr) return { kind: 'pr', number: pr.number, url: pr.html_url };
  if (!plan.ok) return 'already' in plan ? { kind: 'done', path: plan.already } : { kind: 'manual', reason: plan.reason };
  if (!a.push) return { kind: 'no-push' };
  return { kind: 'ready', plan };
}

/** "Setup Flakeprint" with a preview of what will change (setup page, Overview of a repo without data). */
export async function SetupFlakeprint({ gh, owner, repo, status }: { gh: GitHubClient; owner: string; repo: string; status?: SetupStatus }) {
  const st = status ?? (await setupStatus(gh, owner, repo));
  switch (st.kind) {
    case 'error':
      return <Panel role="alert">{st.message}</Panel>;
    case 'pr':
      return (
        <p>
          A setup pull request is open: <Ext href={st.url}>#{st.number}</Ext>. Merge it, then run your tests once.
        </p>
      );
    case 'done':
      return (
        <p>
          Flakeprint is already set up: <code>{st.path}</code> uses it.
        </p>
      );
    case 'manual':
      return <p>Automatic setup is not possible: {st.reason}. Set it up by hand with the steps on the setup page.</p>;
    case 'no-push':
      return <p>You need write access to {owner}/{repo} to run actions.</p>;
  }
  const plan = st.plan;
  return (
    <ActionForm action={setupFlakeprint} label="Setup Flakeprint" name={`Setup Flakeprint on ${owner}/${repo}`}>
      <Hidden owner={owner} repo={repo} />
      Opens a pull request with your GitHub account that {plan.create ? 'creates' : 'edits'} <code>{plan.path}</code>:
      <ul>
        {plan.changes.map((c) => (
          <li key={c}>{c.replace(/`/g, '')}</li>
        ))}
      </ul>
      Check that the test step writes reports matching <code>{plan.reportGlob}</code>
      {plan.hint ? ` (${plan.framework}: ${plan.hint.replace(/`/g, '')})` : ''}. Nothing is merged automatically.
    </ActionForm>
  );
}

/** The top-bar action on the Overview: the setup button itself, the open setup PR, or nothing once set up. */
export function SetupTopAction({ owner, repo, status }: { owner: string; repo: string; status: SetupStatus }) {
  const pill = { width: 'auto', padding: '9px 18px' } as const;
  switch (status.kind) {
    case 'ready':
      return <SetupPill action={setupFlakeprint} owner={owner} repo={repo} file={status.plan.path} />;
    case 'pr':
      return (
        <a className="new-space-btn action-pill-btn" style={pill} href={status.url} target="_blank" rel="noreferrer">
          <span>Setup PR #{status.number}</span>
          <span className="action-extra-words">· review &amp; merge</span>
        </a>
      );
    case 'done':
      return null;
    default:
      // Not possible automatically (or no access): the page explains why.
      return (
        <a className="new-space-btn action-pill-btn" style={pill} href={`/repos/${owner}/${repo}/setup`}>
          <span>Setup Flakeprint</span>
          <span className="action-extra-words">· {status.kind === 'no-push' ? 'needs write access' : 'see why'}</span>
        </a>
      );
  }
}

/** The signed-in user's own "Max open fix PRs" (cookie fp_prefs). */
export async function FixPrefs() {
  const limit = readFixLimit((await cookies()).get(PREFS_COOKIE)?.value);
  return (
    <ActionForm action={savePrefs} label="Save" name="Save fix PR limit">
      <label>
        Max open fix PRs (yours) <input type="number" name="fixPrLimit" min={0} max={50} step={1} required defaultValue={limit} style={{ width: '4em' }} />
      </label>
    </ActionForm>
  );
}
