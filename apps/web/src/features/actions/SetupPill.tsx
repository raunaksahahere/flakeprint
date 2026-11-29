'use client';
import { useActionState } from 'react';
import type { ActionResult } from './ActionForm';

/** The top-bar "Setup Flakeprint" button: runs the setup action in place (no trip to the guide). */
export function SetupPill({ action, owner, repo, file }: { action: (prev: ActionResult | null, fd: FormData) => Promise<ActionResult>; owner: string; repo: string; file: string }) {
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} className="setup-pill-form">
      <input type="hidden" name="owner" value={owner} />
      <input type="hidden" name="repo" value={repo} />
      {state?.ok && state.url ? (
        <a className="new-space-btn action-pill-btn" style={{ width: 'auto', padding: '9px 18px' }} href={state.url} target="_blank" rel="noreferrer">
          <span>Review setup PR</span>
          <span className="action-extra-words">· then merge</span>
        </a>
      ) : (
        <button type="submit" className="new-space-btn action-pill-btn" style={{ width: 'auto', padding: '9px 18px' }} disabled={pending} aria-label={`Setup Flakeprint on ${owner}/${repo}`} title={`Opens a pull request that adds Flakeprint to ${file}`}>
          <span>{pending ? 'Setting up…' : 'Setup Flakeprint'}</span>
          <span className="action-extra-words">· opens a PR</span>
        </button>
      )}
      <span role="status" className={`setup-pill-status${state ? (state.ok ? ' ok' : ' bad') : ''}`}>
        {state ? (
          <>
            <b>{state.ok ? 'Done:' : 'Not done:'}</b> {state.message}
            {state.url && !state.ok ? (
              <>
                {' '}
                <a href={state.url}>{state.url}</a>
              </>
            ) : null}
          </>
        ) : null}
      </span>
    </form>
  );
}
