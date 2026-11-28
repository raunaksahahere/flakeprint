'use client';
import { useActionState } from 'react';
import type { ReactNode } from 'react';
import { Table } from '@/components/ui';
import type { ActionResult } from './admin';

/** A form bound to a Server Action; the result is announced in a status region. Works without JS too. */
export function ActionForm({ action, label, name, children }: { action: (prev: ActionResult | null, fd: FormData) => Promise<ActionResult>; label: string; name?: string; children?: ReactNode }) {
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} className="admin-action">
      {children}{' '}
      <button type="submit" disabled={pending} aria-label={name}>
        {label}
      </button>{' '}
      <span role="status">
        {pending ? 'Working…' : state ? (
          <>
            <b>{state.ok ? 'Done:' : 'Error:'}</b> {state.message}
            {state.url ? (
              <>
                {' '}
                <a href={state.url}>{state.url}</a>
              </>
            ) : null}
          </>
        ) : null}
      </span>
      {state?.checks?.length ? (
        <Table label={`token checks${name ? ` (${name})` : ''}`} head={['Permission', 'OK', 'Detail']}>
          {state.checks.map((c) => (
            <tr key={c.permission}>
              <td>{c.permission}</td>
              <td>{c.ok ? 'yes' : 'NO'}</td>
              <td>{c.detail}</td>
            </tr>
          ))}
        </Table>
      ) : null}
    </form>
  );
}
