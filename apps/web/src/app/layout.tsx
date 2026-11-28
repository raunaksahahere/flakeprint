import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { UserMenu } from '@/features/auth/UserMenu';
import { currentSession } from '@/features/auth/guard';
import { isAdmin } from '@/features/admin/admin';
import { ConfigError } from '@/lib/config';
import { ThemeToggle } from '@/components/ThemeToggle';
import '@/styles/globals.css';

export const metadata: Metadata = {
  title: 'Flakeprint',
  description: 'Evidence for tests that fail and then pass on unchanged code.',
};

async function sessionOrNone() {
  try {
    return await currentSession();
  } catch (e) {
    if (e instanceof ConfigError) return undefined;
    throw e;
  }
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const session = await sessionOrNone();
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <a className="skip" href="#main">
          Skip to content
        </a>
        <header>
          <a href={session ? '/repos' : '/'}>
            <b>Flakeprint</b>
          </a>
          <span>
            <ThemeToggle /> {session ? <UserMenu user={session.user} admin={isAdmin(session.user.login)} /> : null}
          </span>
        </header>
        <main id="main">{children}</main>
        <footer className="tabs" style={{ maxWidth: 1000, margin: '0 auto', padding: '0 16px 16px', fontSize: 13 }}>
          Shortcuts: <kbd>/</kbd> search · <kbd>t</kbd> theme
        </footer>
      </body>
    </html>
  );
}
