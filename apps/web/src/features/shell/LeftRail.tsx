'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

export interface RailUser {
  login: string;
  name?: string | null | undefined;
  avatarUrl: string;
}

export interface RailProject {
  owner: string;
  name: string;
  fullName: string;
}

interface LeftRailProps {
  user: RailUser | null;
  projects: RailProject[];
  /** Host of the GitHub API the dashboard reads from (shown in the account popover). */
  apiHost: string;
}

interface NavItem {
  key: string;
  label: string;
  href: string;
  icon: ReactNode;
}

const ICONS = {
  home: <path d="M2 7L8 2L14 7V14H10V10H6V14H2V7Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />,
  landing: (
    <>
      <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="1.5" />
      <path d="M2 8H14M8 2C9.8 4 9.8 12 8 14C6.2 12 6.2 4 8 2Z" stroke="currentColor" strokeWidth="1.3" />
    </>
  ),
  inputs: <path d="M3 4H13M3 8H13M3 12H9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />,
  overview: (
    <>
      <rect x="2" y="2" width="5" height="5" rx="1" stroke="currentColor" strokeWidth="1.5" />
      <rect x="9" y="2" width="5" height="5" rx="1" stroke="currentColor" strokeWidth="1.5" />
      <rect x="2" y="9" width="5" height="5" rx="1" stroke="currentColor" strokeWidth="1.5" />
      <rect x="9" y="9" width="5" height="5" rx="1" stroke="currentColor" strokeWidth="1.5" />
    </>
  ),
  flaky: <path d="M3 5C4.2 3.2 6 2.5 8 2.5C10.6 2.5 12.6 4 13.3 6.3M13.3 6.3V3.6M13.3 6.3H10.6M13 11C11.8 12.8 10 13.5 8 13.5C5.4 13.5 3.4 12 2.7 9.7M2.7 9.7V12.4M2.7 9.7H5.4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />,
  broken: (
    <>
      <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="1.5" />
      <path d="M5.8 5.8L10.2 10.2M10.2 5.8L5.8 10.2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </>
  ),
  tests: <path d="M3 4H4M6 4H13M3 8H4M6 8H13M3 12H4M6 12H13" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />,
  analytics: <path d="M2.5 13.5H13.5M4 11V8M7 11V4.5M10 11V6.5M13 11V3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />,
  runs: <path d="M5 3.5L12 8L5 12.5V3.5Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />,
  quickstart: <path d="M5 4L2 8L5 12M11 4L14 8L11 12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />,
};

function Icon({ children }: { children: ReactNode }) {
  return (
    <span className="rail-icon" aria-hidden="true">
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        {children}
      </svg>
    </span>
  );
}

/** `/repos/{owner}/{repo}/…` → the project and the sub-path, otherwise undefined. */
function projectFromPath(pathname: string): { owner: string; repo: string; sub: string } | undefined {
  const m = /^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/.exec(pathname);
  return m ? { owner: decodeURIComponent(m[1]!), repo: decodeURIComponent(m[2]!), sub: m[3] ?? '' } : undefined;
}

function activeKey(pathname: string, search: string): string {
  const p = projectFromPath(pathname);
  if (!p) return pathname === '/inputs' ? 'inputs' : 'home';
  if (p.sub === '') return 'overview';
  if (p.sub === '/tests') {
    const state = new URLSearchParams(search).get('state');
    return state === 'flaky' ? 'flaky' : state === 'broken' ? 'broken' : 'tests';
  }
  if (p.sub.startsWith('/tests/') || p.sub === '/compare') return 'tests';
  if (p.sub.startsWith('/analytics')) return 'analytics';
  if (p.sub.startsWith('/runs')) return 'runs';
  if (p.sub.startsWith('/setup')) return 'quickstart';
  return 'overview';
}

function initials(user: RailUser): string {
  const src = (user.name || user.login).trim();
  const parts = src.split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? parts[0]?.[1] ?? '')).toUpperCase() || 'FP';
}

export function LeftRail({ user, projects, apiHost }: LeftRailProps) {
  const pathname = usePathname() ?? '/repos';
  const [search, setSearch] = useState('');
  const [accountOpen, setAccountOpen] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const avatarRefs = useRef<HTMLImageElement[]>([]);

  useEffect(() => {
    setSearch(window.location.search);
  }, [pathname]);

  // An avatar that failed before hydration never fires onError: check it once mounted.
  useEffect(() => {
    if (avatarRefs.current.some((img) => img.complete && img.naturalWidth === 0)) setAvatarFailed(true);
  }, []);

  const project = projectFromPath(pathname);
  const active = activeKey(pathname, search);
  const base = project ? `/repos/${encodeURIComponent(project.owner)}/${encodeURIComponent(project.repo)}` : '';
  const openedFullName = project ? `${project.owner}/${project.repo}`.toLowerCase() : null;

  const nav: NavItem[] = project
    ? [
        { key: 'overview', label: 'Project Overview', href: base, icon: ICONS.overview },
        { key: 'flaky', label: 'Flaky Tests', href: `${base}/tests?state=flaky`, icon: ICONS.flaky },
        { key: 'broken', label: 'Broken Tests', href: `${base}/tests?state=broken`, icon: ICONS.broken },
        { key: 'tests', label: 'All Tests', href: `${base}/tests`, icon: ICONS.tests },
        { key: 'analytics', label: 'Analytics', href: `${base}/analytics`, icon: ICONS.analytics },
        { key: 'runs', label: 'Workflow Runs', href: `${base}/runs`, icon: ICONS.runs },
        { key: 'quickstart', label: 'Setup Flakeprint', href: `${base}/setup`, icon: ICONS.quickstart },
      ]
    : [
        { key: 'home', label: 'Home', href: '/repos', icon: ICONS.home },
        { key: 'landing', label: 'Landing Page', href: '/', icon: ICONS.landing },
        { key: 'inputs', label: 'Action Inputs', href: '/inputs', icon: ICONS.inputs },
      ];

  const sorted = [...projects].sort((a, b) => (a.fullName.toLowerCase() === openedFullName ? -1 : b.fullName.toLowerCase() === openedFullName ? 1 : 0));
  const signIn = `/api/auth/login?next=${encodeURIComponent(pathname)}`;

  const avatar = (size: number) =>
    user && !avatarFailed ? (
      <img
        ref={(el) => {
          if (el && !avatarRefs.current.includes(el)) avatarRefs.current.push(el);
        }}
        src={user.avatarUrl}
        alt={`@${user.login}`}
        className="account-avatar-img"
        style={{ width: size, height: size }}
        onError={() => setAvatarFailed(true)}
      />
    ) : (
      <span className="account-avatar-fallback" style={{ width: size, height: size, fontSize: size < 30 ? '10px' : undefined }}>
        {user ? initials(user) : 'FP'}
      </span>
    );

  return (
    <>
      <aside className={`left-rail${mobileMenuOpen ? ' mobile-open' : ''}`}>
        <div className="mobile-bar-header">
          <a href="/repos" className="brand-row" style={{ marginBottom: 0, padding: 0 }}>
            <img src="/flakeprint-logo.png" alt="Flakeprint logo" style={{ width: '30px', height: '30px', borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }} />
            <span className="brand-name" style={{ fontSize: '17px' }}>
              Flakeprint
            </span>
          </a>
          <div className="mobile-bar-actions">
            {user ? (
              <button
                type="button"
                className="mobile-avatar-pill"
                onClick={() => {
                  setMobileMenuOpen(true);
                  setAccountOpen(true);
                }}
                aria-label="Open account details"
              >
                {avatar(28)}
              </button>
            ) : null}
            <button type="button" className="mobile-menu-toggle" onClick={() => setMobileMenuOpen((o) => !o)} aria-expanded={mobileMenuOpen} aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}>
              {mobileMenuOpen ? '✕ Close' : '☰ Menu'}
            </button>
          </div>
        </div>

        <div className="left-rail-top-group">
          <a href="/repos" className="brand-row desktop-brand-row">
            <img src="/flakeprint-logo.png" alt="Flakeprint logo" style={{ width: '34px', height: '34px', borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }} />
            <span className="brand-name rail-label">Flakeprint</span>
          </a>

          <nav className="rail-nav" aria-label="Primary">
            {project ? (
              <a className="rail-btn" href="/repos" title="Back to Projects">
                <Icon>{ICONS.home}</Icon>
                <span className="rail-label">All Projects</span>
              </a>
            ) : null}
            {nav.map((item) => (
              <a key={item.key} className={`rail-btn${active === item.key ? ' active' : ''}`} href={item.href} title={item.label} aria-current={active === item.key ? 'page' : undefined}>
                <Icon>{item.icon}</Icon>
                <span className="rail-label">{item.label}</span>
              </a>
            ))}
          </nav>

          {user ? (
            <div className="spaces-block">
              <button type="button" className="spaces-collapsed-btn" title="Projects" aria-label="Projects">
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M2 4.5C2 3.67 2.67 3 3.5 3H6.2L7.6 4.5H12.5C13.33 4.5 14 5.17 14 6V11.5C14 12.33 13.33 13 12.5 13H3.5C2.67 13 2 12.33 2 11.5V4.5Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
                </svg>
              </button>

              <div className="spaces-expanded">
                <div className="spaces-head">
                  <span style={{ background: 'var(--lime)', color: '#141414', border: '1.5px solid #141414', padding: '3px 10px', borderRadius: '999px', fontWeight: 700 }}>Projects ({projects.length})</span>
                </div>
                <div className="proj-dropdown-menu" role="list" aria-label="Projects list">
                  {sorted.length ? (
                    sorted.map((p) => (
                      <a
                        key={p.fullName}
                        role="listitem"
                        className={`proj-dropdown-item${p.fullName.toLowerCase() === openedFullName ? ' selected' : ''}`}
                        href={`/repos/${encodeURIComponent(p.owner)}/${encodeURIComponent(p.name)}`}
                        title={p.fullName}
                        aria-current={p.fullName.toLowerCase() === openedFullName ? 'page' : undefined}
                      >
                        {p.name}
                      </a>
                    ))
                  ) : (
                    <span className="proj-dropdown-item" style={{ cursor: 'default' }}>
                      No repositories yet
                    </span>
                  )}
                </div>
              </div>
            </div>
          ) : null}
        </div>

        <div className="account-section">
          {user ? (
            <>
              {accountOpen && (
                <div className="account-popover">
                  <div className="account-pop-row">
                    <span>GitHub</span>
                    <code>@{user.login}</code>
                  </div>
                  <div className="account-pop-row">
                    <span>Access</span>
                    <code>Writes only on your actions</code>
                  </div>
                  <div className="account-pop-row">
                    <span>API</span>
                    <code>{apiHost}</code>
                  </div>
                  <form action="/api/auth/logout" method="post">
                    <button type="submit" className="account-signout-btn">
                      Sign out
                    </button>
                  </form>
                </div>
              )}

              <button type="button" className="account-btn" onClick={() => setAccountOpen((o) => !o)} title={`${user.name ?? user.login} (@${user.login})`} aria-expanded={accountOpen}>
                <span className="account-avatar-wrap">
                  {avatar(34)}
                  <span className="account-online-dot" aria-hidden="true" />
                </span>
                <span className="rail-label account-meta">
                  <span className="account-name">{user.name || user.login}</span>
                  <span className="account-sub">@{user.login} · Signed in with GitHub</span>
                </span>
              </button>
            </>
          ) : (
            <a className="account-btn" href={signIn} title="Sign in with GitHub">
              <span className="account-avatar-wrap">{avatar(34)}</span>
              <span className="rail-label account-meta">
                <span className="account-name">Sign in with GitHub</span>
                <span className="account-sub">See your repositories</span>
              </span>
            </a>
          )}
        </div>
      </aside>

      <nav className="mobile-bottom-nav" aria-label="Mobile quick navigation">
        {project ? (
          <>
            <a className="mobile-tab-btn" href="/repos">
              <span>← Home</span>
            </a>
            <a className={`mobile-tab-btn${active === 'overview' ? ' active' : ''}`} href={base}>
              <span>Overview</span>
            </a>
            <a className={`mobile-tab-btn${active === 'quickstart' ? ' active' : ''}`} href={`${base}/setup`}>
              <span>Setup</span>
            </a>
            <button type="button" className={`mobile-tab-btn${mobileMenuOpen ? ' active' : ''}`} onClick={() => setMobileMenuOpen((o) => !o)}>
              <span>Menu</span>
            </button>
          </>
        ) : (
          <>
            <a className={`mobile-tab-btn${active === 'home' ? ' active' : ''}`} href="/repos">
              <span>Home</span>
            </a>
            <button type="button" className={`mobile-tab-btn${mobileMenuOpen ? ' active' : ''}`} onClick={() => setMobileMenuOpen((o) => !o)}>
              <span>Projects</span>
            </button>
            <a className={`mobile-tab-btn${active === 'inputs' ? ' active' : ''}`} href="/inputs">
              <span>Inputs</span>
            </a>
            <a className="mobile-tab-btn" href="/">
              <span>Landing</span>
            </a>
          </>
        )}
      </nav>
    </>
  );
}
