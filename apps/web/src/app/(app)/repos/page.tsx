import { requirePageSession } from '@/features/auth/guard';
import { EvidenceTable } from '@/features/dashboard/EvidenceTable';
import { ago, projectSummary, recentFindings, shortName } from '@/features/dashboard/summary';
import type { FindingView, ProjectSummary } from '@/features/dashboard/summary';
import { loadRepoHistory } from '@/features/history/load';
import { accessibleRepos } from '@/features/repos/repos';
import { TopUtility } from '@/features/shell/TopUtility';

export const dynamic = 'force-dynamic';

/** Repositories whose history is loaded for the home page (each is one data-branch read). */
const MAX_PROJECTS = 24;
const RECENT_UNADDED = 4;

const byRecentRepo = (a: { pushedAt?: string | undefined; fullName: string }, b: { pushedAt?: string | undefined; fullName: string }) =>
  (b.pushedAt ?? '').localeCompare(a.pushedAt ?? '') || a.fullName.localeCompare(b.fullName);

const BADGE: Record<string, string> = { 'confirmed-flaky': 'Flaky', 'suspected-flaky': 'Suspected', 'new-failure': 'New', broken: 'Broken', recovering: 'Recover' };

export default async function ReposPage() {
  const { gh, cfg } = await requirePageSession('/repos');
  const repos = await accessibleRepos(gh);
  const installUrl = `${cfg.githubWebUrl}/apps/${encodeURIComponent(cfg.appSlug)}/installations/new`;

  const loaded = await Promise.all(
    [...repos].sort(byRecentRepo).slice(0, MAX_PROJECTS).map(async (r) => {
      try {
        const h = await loadRepoHistory(gh, r.owner, r.name, cfg.dataBranch);
        return { r, summary: projectSummary(r.owner, r.name, h), findings: h.exists ? recentFindings(h, r.fullName) : [], error: undefined };
      } catch (e) {
        return { r, summary: undefined, findings: [] as FindingView[], error: (e as Error).message };
      }
    }),
  );
  const added = loaded
    .filter((x): x is typeof x & { summary: ProjectSummary } => !!x.summary?.exists)
    .sort((a, b) => (b.summary.lastRecordedAt ?? '').localeCompare(a.summary.lastRecordedAt ?? '') || a.r.fullName.localeCompare(b.r.fullName));
  const unadded = loaded.filter((x) => !x.summary?.exists);
  const recentUnadded = unadded.slice(0, RECENT_UNADDED);
  const summaries = loaded.map((x) => x.summary).filter((s): s is ProjectSummary => !!s);
  const recorded = summaries.filter((s) => s.exists);
  const totalAttempts = summaries.reduce((t, s) => t + s.attempts, 0);
  const tracked = summaries.reduce((t, s) => t + s.tracked, 0);
  const healthy = summaries.reduce((t, s) => t + s.healthy, 0);
  const flaky = summaries.reduce((t, s) => t + s.flaky, 0);
  const broken = summaries.reduce((t, s) => t + s.broken, 0);
  const findings = loaded.flatMap((x) => x.findings).sort((a, b) => (a.recordedAt < b.recordedAt ? 1 : -1));
  const latest = findings.slice(0, 3);
  const feed = findings.filter((f) => f.state !== 'recovering' || f.failures > 0).slice(0, 8);

  return (
    <>
      <main id="main" className="center-canvas">
        <TopUtility placeholder="Search tested projects or suites..." action={{ label: '+ Import Projects', extra: '· from GitHub', href: installUrl }} />

        <div className="greeting-row">
          <div>
            <h1 className="greeting-title">Projects Home</h1>
            <div className="greeting-sub">Repositories that both you and the Flakeprint app installation can access. Select one to inspect how Flakeprint classified its test runs.</div>
          </div>
          <div className="quick-counters">
            <div className="counter-item">
              <span className="counter-arrow">↗</span>
              <span>
                Projects<span className="counter-sup">({repos.length})</span>
              </span>
            </div>
            <div className="counter-item">
              <span className="counter-arrow">↗</span>
              <span>
                Shards<span className="counter-sup">({totalAttempts})</span>
              </span>
            </div>
          </div>
        </div>

        <h2 className="block-title">
          Tested Projects<span className="block-sup" data-search-count="projects">({added.length})</span>
        </h2>
        {repos.length === 0 ? (
          <section className="panel-white">
            No repositories yet. <a href={installUrl}>Install the Flakeprint app</a> on a repository you can access, then reload.
          </section>
        ) : added.length === 0 ? (
          <section className="panel-white">No repositories have Flakeprint history yet. Set up Flakeprint on one of the recent repositories below.</section>
        ) : (
          <div className="projects-2col" aria-label="tested repositories">
            {added.map(({ r, summary: s }) => (
              <a key={r.fullName} className="project-card lime" href={`/repos/${encodeURIComponent(r.owner)}/${encodeURIComponent(r.name)}`} data-search={`${r.fullName} ${s.suites.join(' ')}`} data-search-group="projects">
                <div className="project-card-head">
                  <div style={{ minWidth: 0 }}>
                    <div className="project-card-name">{r.fullName}</div>
                    <div className="project-card-suite">
                      {`${s.suites.slice(0, 2).join(' / ') || 'recorded'}${s.suites.length > 2 ? ` +${s.suites.length - 2}` : ''}`}
                    </div>
                  </div>
                  <div className="card-big-num tabular">{s.healthyRate !== undefined ? `${Math.round(s.healthyRate)}%` : '—'}</div>
                </div>
                <div className="project-metrics tabular">
                  <span>Flaky: {s.flaky}</span>
                  <span>Broken: {s.broken}</span>
                  <span>Shards: {s.attempts}</span>
                  <span>Last run: {ago(s.lastRecordedAt)}</span>
                  <span>Open Overview →</span>
                </div>
              </a>
            ))}
          </div>
        )}

        {recentUnadded.length > 0 ? (
          <>
            <h2 className="block-title">
              Unadded Projects<span className="block-sup" data-search-count="unadded">({recentUnadded.length})</span>
              {unadded.length > RECENT_UNADDED ? (
                <span className="block-sup">
                  · recent {RECENT_UNADDED} of {unadded.length}
                </span>
              ) : null}
            </h2>
            <div className="projects-2col" aria-label="unadded repositories">
              {recentUnadded.map(({ r, error }) => (
                <a key={r.fullName} className="project-card unadded" href={`/repos/${encodeURIComponent(r.owner)}/${encodeURIComponent(r.name)}`} data-search={r.fullName} data-search-group="unadded">
                  <div className="project-card-head">
                    <div style={{ minWidth: 0 }}>
                      <div className="project-card-name">{r.fullName}</div>
                      <div className="project-card-suite">
                        {error ? `Could not read history: ${error}` : `No ${cfg.dataBranch} branch yet · ${r.private ? 'private' : 'public'}`}
                      </div>
                    </div>
                    <div className="card-big-num tabular">—</div>
                  </div>
                  <div className="project-metrics tabular">
                    {!error ? <span>Setup Flakeprint →</span> : null}
                  </div>
                </a>
              ))}
            </div>
          </>
        ) : null}
        {repos.length > MAX_PROJECTS ? (
          <p className="greeting-sub">
            Checked the {MAX_PROJECTS} most recent of {repos.length} repositories.
          </p>
        ) : null}

        <h2 className="block-title">
          Latest Cross-Project Findings<span className="block-sup">({latest.length})</span>
        </h2>
        {latest.length === 0 ? (
          <section className="panel-white">No flaky, broken or new failures in the recent commits of these repositories.</section>
        ) : (
          <div className="work-list">
            {latest.map((f) => (
              <div key={`${f.repo}|${f.idHash}|${f.settingsKey}`} className="work-row finding-card" data-search={`${f.repo} ${f.name} ${f.settingsKey} ${f.label}`}>
                <div className="work-row-top">
                  <div style={{ minWidth: 0 }}>
                    <div className="work-path">
                      {f.label} · {f.repo} · <code>{f.settingsKey}</code>
                    </div>
                    <a className="work-title" href={`/repos/${f.repo}/tests/${f.idHash}`}>
                      {f.name}
                    </a>
                  </div>
                  <span className="work-meta tabular">{f.evidence.length} runs</span>
                </div>
                <div className="finding-expand">
                  <div style={{ fontSize: '12.5px', color: 'var(--ink-muted)' }}>{f.explanation}</div>
                  <EvidenceTable finding={f} />
                </div>
              </div>
            ))}
          </div>
        )}
      </main>

      <aside className="right-rail">
        <h2 className="global-header">Global Activities</h2>

        <div className="kpi-black" tabIndex={0}>
          <div className="kpi-top">
            <div>
              <div className="kpi-label">Total Projects</div>
              <div className="kpi-num tabular">{repos.length}</div>
              <div className="kpi-sub">{recorded.length} with Flakeprint history</div>
            </div>
            <span className="kpi-chip">{recorded.length ? 'Active' : 'Not set up'}</span>
          </div>
          <div className="stat-expand">
            <div className="stat-big-value tabular">
              {recorded.length} / {repos.length}
            </div>
            <div className="stat-detail-note">
              {flaky} flaky · {broken} broken across all repos
            </div>
          </div>
        </div>

        <div className="kpi-lime" tabIndex={0}>
          <div className="kpi-top">
            <div>
              <div className="kpi-label">Global Health</div>
              <div className="kpi-num tabular">{tracked ? `${((healthy / tracked) * 100).toFixed(1)}%` : '—'}</div>
              <div className="kpi-sub">Across {totalAttempts} recorded shards</div>
            </div>
          </div>
          <div className="stat-expand">
            <div className="stat-big-value tabular">
              {healthy} / {tracked}
            </div>
            <div className="stat-detail-note">healthy tests of {tracked} tracked</div>
          </div>
        </div>

        <div className="feed-card rose-theme" tabIndex={0}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div className="feed-title">Recent Failures</div>
            <span style={{ fontSize: '11px', fontWeight: 700, color: '#e11d48' }}>{feed.length} events</span>
          </div>
          <div className="feed-scroll-body">
            {feed.length === 0 ? <div className="feed-extra">Nothing failed in the recent recorded commits.</div> : null}
            {feed.map((f) => (
              <a key={`feed-${f.repo}|${f.idHash}|${f.settingsKey}`} className="feed-row" href={`/repos/${f.repo}/tests/${f.idHash}`}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                    <span className="rose-badge">{BADGE[f.state] ?? f.label}</span>
                    <span className="feed-name">
                      {shortName(f)} · {f.repo.split('/')[1]}
                    </span>
                  </div>
                  <div className="feed-extra">
                    {f.fingerprint ? <code>{f.fingerprint.slice(0, 10)}</code> : null}
                    {f.fingerprint ? ' · ' : ''}
                    {f.pattern} on commit <code>{f.sha.slice(0, 7)}</code>
                  </div>
                </div>
                <span className="feed-time">{ago(f.recordedAt)}</span>
              </a>
            ))}
          </div>
        </div>
      </aside>
    </>
  );
}
