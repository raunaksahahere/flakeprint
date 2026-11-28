'use client';
import { useActionState } from 'react';
import type { ReactNode } from 'react';

/** What a Server Action returns to the UI. `url` is only ever an http(s) link. */
export interface ActionResult {
  ok: boolean;
  message: string;
  url?: string;
}

/** A form bound to a Server Action; the result is announced in a status region. Works without JS too. */
export function ActionForm({ action, label, name, children }: { action: (prev: ActionResult | null, fd: FormData) => Promise<ActionResult>; label: string; name?: string; children?: ReactNode }) {
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} className="filters">
      {children}{' '}
      <button type="submit" disabled={pending} aria-label={name}>
        {label}
      </button>{' '}
      <span role="status">
        {pending ? 'Working…' : state ? (
          <>
            <b>{state.ok ? 'Done:' : 'Not done:'}</b> {state.message}
            {state.url ? (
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
