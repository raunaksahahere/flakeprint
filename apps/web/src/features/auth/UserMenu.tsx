import type { Session } from './session';

/** Signed-in user and the sign-out button (a same-origin POST). */
export function UserMenu({ user, admin = false }: { user: Session['user']; admin?: boolean }) {
  return (
    <form action="/api/auth/logout" method="post" className="user">
      Signed in as <b>{user.login}</b> {admin ? <a href="/admin">Admin</a> : null} <button type="submit">Sign out</button>
    </form>
  );
}
