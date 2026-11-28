import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { UserMenu } from '@/features/auth/UserMenu';
import { currentSession } from '@/features/auth/guard';
import { ConfigError } from '@/lib/config';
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
    <html lang="en">
      <body>
        <header>
          <a href={session ? '/repos' : '/'}>
            <b>Flakeprint</b>
          </a>
          {session ? <UserMenu user={session.user} /> : null}
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
