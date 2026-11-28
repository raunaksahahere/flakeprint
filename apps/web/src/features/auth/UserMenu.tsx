import type { Session } from './session';

/** Signed-in user and the sign-out button (a same-origin POST). */
export function UserMenu({ user }: { user: Session['user'] }) {
  return (
    <form action="/api/auth/logout" method="post" className="user">
      Signed in as <b>{user.login}</b> <button type="submit">Sign out</button>
    </form>
  );
}
