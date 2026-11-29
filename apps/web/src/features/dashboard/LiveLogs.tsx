'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { LogRow, LogsView } from './logs';

const LIVE_MS = 5000;
const IDLE_MS = 30000;

function clock(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

function Row({ log, project, big }: { log: LogRow; project: string; big?: boolean }) {
  const [time, setTime] = useState('');
  // Local time is formatted in the browser so the server's time zone never shows.
  useEffect(() => setTime(clock(log.time)), [log.time]);
  return (
    <a href={log.href} className="live-log-row" style={big ? { padding: '12px 14px', fontSize: '13px' } : undefined}>
      <div className="live-log-top">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: big ? '10px' : '6px', minWidth: 0 }}>
          <span className={`live-log-tag ${log.tone}`}>{log.kind}</span>
          {big ? <span className={`live-log-tag ${log.tone}`}>{log.status}</span> : null}
          <code style={{ fontSize: big ? '13px' : '11px', color: '#ffffff', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {big ? log.msg : `${log.status} · ${log.msg}`}
          </code>
        </span>
        <span className="tabular" style={{ fontSize: big ? '12px' : '10px', color: 'rgba(255,255,255,0.55)', flexShrink: 0 }} title={log.time}>
          {time}
        </span>
      </div>
      <div className="live-log-detail" style={big ? { fontSize: '12px', marginTop: '6px' } : undefined}>
        <code>{project}</code> · {log.detail}
      </div>
    </a>
  );
}

/** Live Stress & Check Logs: polls /api/repos/{owner}/{repo}/logs, faster while a run is in progress. */
export function LiveLogs({ owner, repo, branch, initial }: { owner: string; repo: string; branch: string; initial: LogsView }) {
  const [view, setView] = useState<LogsView>(initial);
  const [error, setError] = useState<string | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    let live = view.live;
    if (document.visibilityState === 'visible') {
      try {
        const res = await fetch(`/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/logs`, { cache: 'no-store' });
        const body = await res.json();
        if (res.ok) {
          setView(body as LogsView);
          setError(null);
          live = (body as LogsView).live;
        } else setError(body.error ?? `HTTP ${res.status}`);
      } catch (e) {
        setError((e as Error).message);
      }
    }
    timer.current = setTimeout(load, live ? LIVE_MS : IDLE_MS);
  }, [owner, repo, view.live]);

  useEffect(() => {
    timer.current = setTimeout(load, view.live ? LIVE_MS : IDLE_MS);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [load, view.live]);

  useEffect(() => {
    if (!fullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFullscreen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fullscreen]);

  const project = repo;
  const badge = view.live ? '● LIVE' : '● IDLE';

  return (
    <>
      <div className="live-logs-card">
        <div className="live-logs-head">
          <span style={{ fontSize: '14px', fontWeight: 700 }}>Live Stress &amp; Check Logs</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span className="live-logs-badge" title={view.live ? 'A workflow run is in progress; updating every 5 s' : 'No run in progress; checking every 30 s'}>
              {badge}
            </span>
            <button type="button" className="live-logs-fs-btn" onClick={() => setFullscreen(true)} title="Open logs in full screen" aria-label="Open logs in full screen">
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M2 6V2H6M10 2H14V6M14 10V14H10M6 14H2V10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </div>
        </div>
        <div className="live-logs-list">
          {view.rows.length === 0 ? <div className="live-log-detail">No workflow runs or recorded attempts yet.</div> : null}
          {view.rows.map((log) => (
            <Row key={log.id} log={log} project={project} />
          ))}
        </div>
        <div className="stat-expand">
          <div className="stat-detail-note" style={{ color: 'rgba(255,255,255,0.78)' }}>
            {error ? `Update failed: ${error} (retrying)` : (
              <>
                Scroll to inspect {view.rows.length} stress &amp; check events · history on <code>{branch}</code>
              </>
            )}
          </div>
        </div>
      </div>

      {fullscreen &&
        createPortal(
          <div className="live-logs-fs-overlay" role="dialog" aria-modal="true" aria-label="Full screen live stress and check logs" onClick={() => setFullscreen(false)}>
            <div className="live-logs-fs-panel" onClick={(e) => e.stopPropagation()}>
              <div className="live-logs-head">
                <div>
                  <div style={{ fontSize: '18px', fontWeight: 700 }}>
                    Live Stress &amp; Check Logs — {owner}/{repo}
                  </div>
                  <div style={{ fontSize: '12px', color: 'rgba(255,255,255,0.65)', marginTop: '2px' }}>
                    GitHub Actions runs and Flakeprint records · Branch: <code>{branch}</code>
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span className="live-logs-badge">{badge}</span>
                  <button type="button" className="live-logs-fs-close" onClick={() => setFullscreen(false)}>
                    ✕ Close
                  </button>
                </div>
              </div>
              <div className="live-logs-fs-list">
                {view.rows.map((log) => (
                  <Row key={`fs-${log.id}`} log={log} project={project} big />
                ))}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
