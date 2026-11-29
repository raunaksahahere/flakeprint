'use client';

import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

interface TopUtilityProps {
  placeholder: string;
  action?: { label: string; extra: string; href: string; external?: boolean } | undefined;
  /** A rendered action (e.g. a Server Action form) shown instead of `action`. */
  actionNode?: ReactNode;
}

/**
 * Search pill + page action. The search filters the server-rendered items marked with
 * `data-search` inside the centre canvas (project cards, findings); `/` focuses it.
 */
export function TopUtility({ placeholder, action, actionNode }: TopUtilityProps) {
  const [q, setQ] = useState('');
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === '/' && t.tagName !== 'INPUT' && t.tagName !== 'TEXTAREA' && t.tagName !== 'SELECT') {
        e.preventDefault();
        input.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const needle = q.trim().toLowerCase();
    const items = document.querySelectorAll<HTMLElement>('.center-canvas [data-search]');
    items.forEach((el) => {
      el.hidden = !!needle && !(el.dataset.search ?? '').toLowerCase().includes(needle);
    });
    // Section counters show how many items are visible.
    document.querySelectorAll<HTMLElement>('.center-canvas [data-search-count]').forEach((el) => {
      const group = el.dataset.searchCount!;
      const all = document.querySelectorAll<HTMLElement>(`.center-canvas [data-search-group="${group}"]`);
      el.textContent = `(${[...all].filter((x) => !x.hidden).length})`;
    });
  }, [q]);

  return (
    <div className="top-utility">
      <div className="search-pill">
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <circle cx="7" cy="7" r="5" stroke="#72757e" strokeWidth="1.5" />
          <path d="M11 11L14 14" stroke="#72757e" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
        <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} aria-label="Search" aria-keyshortcuts="/" />
      </div>

      {actionNode ?? (action ? (
        <a className="new-space-btn action-pill-btn" style={{ width: 'auto', padding: '9px 18px' }} href={action.href} {...(action.external ? { target: '_blank', rel: 'noreferrer' } : {})}>
          <span>{action.label}</span>
          <span className="action-extra-words">{action.extra}</span>
        </a>
      ) : null)}
    </div>
  );
}
