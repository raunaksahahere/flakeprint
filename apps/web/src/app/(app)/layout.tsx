import type { ReactNode } from 'react';
import { LeftRail } from '@/features/shell/LeftRail';
import { PageLoader } from '@/features/shell/PageLoader';
import { shellContext } from '@/features/shell/context';
import '@/styles/dashboard.css';

export const dynamic = 'force-dynamic';

/** Dashboard shell: left rail + the page (centre canvas and, on some pages, the right rail). */
export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const { user, projects, apiHost } = await shellContext();
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <PageLoader />
      <div className="projector-shell">
        <LeftRail user={user} projects={projects} apiHost={apiHost} />
        {children}
      </div>
    </>
  );
}
