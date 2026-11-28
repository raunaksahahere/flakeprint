import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { currentSession } from '@/lib/auth';
import { ConfigError } from '@/lib/config';
import './globals.css';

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
        <header className="top">
          <a className="brand" href={session ? '/repos' : '/'}>Flakeprint</a>
          {session ? (
            <div className="user">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={session.user.avatarUrl} alt="" />
              <span>{session.user.login}</span>
              <form action="/api/auth/logout" method="post">
                <button className="btn" type="submit">Sign out</button>
              </form>
            </div>
          ) : null}
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
