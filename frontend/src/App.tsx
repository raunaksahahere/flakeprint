import { useState } from 'react';
import flakeprintLogo from './assets/flakeprint-logo.png';
import { DeveloperStory } from './components/DeveloperStory';
import { ACTION_INPUTS, PROJECTS, STATE_SPECS, type FlakeState } from './data/flakeprintData';

type MainView = 'landing' | 'dark-landing' | 'home' | 'project' | 'quickstart' | 'inputs';

const ATTEMPT_DAYS = [
  { label: 'Run', num: '#1', tip: 'checkout.test.ts failed (fp_9a4c2e1b)', h1: 54, h2: 32, c1: '#161a1d', c2: '#d6335c' },
  { label: 'Run', num: '#2', tip: 'checkout.test.ts passed on retry -> Flaky', h1: 38, h2: 68, c1: '#d6335c', c2: '#161a1d' },
  { label: 'Run', num: '#3', tip: 'FAIL -> PASS · checkout.test.ts', h1: 72, h2: 36, c1: 'striped', c2: '#161a1d' },
  { label: 'Run', num: '#4', tip: 'SessionStoreTest intra-run retry', h1: 48, h2: 44, c1: '#ccff00', c2: '#d6335c' },
  { label: 'Run', num: '#5', tip: 'auth.test.ts 3rd consecutive failure', h1: 60, h2: 28, c1: '#d6335c', c2: '#161a1d' },
];

export function App() {
  const [view, setView] = useState<MainView>('home');
  const [openedProjectId, setOpenedProjectId] = useState<string | null>(null);
  const [projMenuOpen, setProjMenuOpen] = useState(false);
  const [projFilterOpen, setProjFilterOpen] = useState(false);
  const [projFilter, setProjFilter] = useState<'all' | 'flaky' | 'broken' | 'healthy'>('all');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | FlakeState>('all');
  const [expandedId, setExpandedId] = useState<FlakeState | null>('confirmed-flaky');
  const [activeDayIdx, setActiveDayIdx] = useState(2);

  // Quickstart YAML state
  const [resultsGlob, setResultsGlob] = useState('**/junit*.xml');
  const [mode, setMode] = useState<'both' | 'record' | 'analyze'>('both');
  const [dataBranch, setDataBranch] = useState('flakeprint-data');
  const [copied, setCopied] = useState(false);

  const activeProject = PROJECTS.find((p) => p.id === openedProjectId) ?? PROJECTS[0];

  const sidebarProjects = PROJECTS.filter((p) => {
    if (projFilter === 'flaky') return p.confirmedFlaky + p.suspectedFlaky > 0;
    if (projFilter === 'broken') return p.broken > 0;
    if (projFilter === 'healthy') return p.healthyRate >= 90;
    return true;
  });

  const filteredProjects = PROJECTS.filter((p) => {
    const q = search.trim().toLowerCase();
    return !q || p.name.toLowerCase().includes(q) || p.suite.toLowerCase().includes(q);
  });

  const filteredFindings = STATE_SPECS.filter((s) => {
    const matchesFilter = filter === 'all' || s.id === filter;
    const q = search.trim().toLowerCase();
    const matchesSearch =
      !q ||
      s.sampleTest.name.toLowerCase().includes(q) ||
      s.sampleTest.settingsKey.toLowerCase().includes(q) ||
      s.label.toLowerCase().includes(q);
    return matchesFilter && matchesSearch;
  });

  const yamlSnippet = [
    'permissions:',
    '  contents: write   # push history to flakeprint-data',
    '  actions: read     # optional: exact job links',
    '',
    'steps:',
    '  - uses: actions/checkout@v7',
    '  - id: tests',
    '    run: npm test',
    '  - uses: flakeprint/action@v0',
    '    if: ${{ !cancelled() }}',
    '    with:',
    `      results: "${resultsGlob || '**/junit*.xml'}"`,
    '      test-outcome: ${{ steps.tests.outcome }}',
    ...(mode !== 'both' ? [`      mode: ${mode}`] : []),
    ...(dataBranch && dataBranch !== 'flakeprint-data' ? [`      data-branch: ${dataBranch}`] : []),
    '      matrix: ${{ toJSON(matrix) }}',
  ].join('\n');

  async function copyYaml() {
    try {
      await navigator.clipboard.writeText(yamlSnippet);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  function openProjectOverview(projectId: string) {
    setOpenedProjectId(projectId);
    setView('project');
  }

  function goBackToHome() {
    setOpenedProjectId(null);
    setView('home');
  }

  if (view === 'landing') {
    return (
      <div className="landing-shell">
        <header className="landing-nav">
          <div className="brand-row" style={{ marginBottom: 0, padding: 0 }}>
            <img
              src={flakeprintLogo}
              alt="Flakeprint logo"
              style={{ width: '36px', height: '36px', borderRadius: '50%', objectFit: 'cover' }}
            />
            <span className="brand-name">Flakeprint</span>
          </div>

          <div className="landing-nav-links">
            <button type="button" className="tab-pill" onClick={() => setView('home')}>
              Projects Home
            </button>
            <button type="button" className="tab-pill" onClick={() => setView('dark-landing')}>
              Dark Lime Edition
            </button>
            <button type="button" className="tab-pill" onClick={() => setView('quickstart')}>
              Quickstart YAML
            </button>
            <button type="button" className="tab-pill active" onClick={() => setView('home')}>
              Open Dashboard
            </button>
          </div>
        </header>

        <div className="landing-container">
          <section className="landing-hero-card">
            <div className="landing-hero-copy">
              <span className="landing-eyebrow">
                <span className="landing-eyebrow-dot" />
                FLAKEPRINT / ZERO-INFRA CI DETECTION
              </span>
              <h1 className="landing-h1">
                Zero-infrastructure flaky test detection.
                <br />
                <em>Catch the flip before it wastes CI.</em>
              </h1>
              <p className="landing-lead">
                Flakeprint runs after your tests, compares executions on the same commit with identical settings, and stores gzip NDJSON shards on your <code>flakeprint-data</code> branch — no external database required.
              </p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
                <button
                  type="button"
                  className="tab-pill"
                  style={{ background: 'var(--lime)', color: 'var(--ink)', padding: '12px 22px', fontWeight: 700 }}
                  onClick={() => setView('home')}
                >
                  Explore Tested Projects →
                </button>
                <button
                  type="button"
                  className="tab-pill"
                  style={{ border: '1.5px solid rgba(255,255,255,0.24)', color: '#ffffff', padding: '12px 20px' }}
                  onClick={() => setView('quickstart')}
                >
                  Configure Action YAML
                </button>
              </div>
              <div className="landing-hero-note">
                <span className="landing-pulse" />
                <span>Deterministic rules decide · 223 passing checks · 10+ report formats (v0.3.0)</span>
              </div>
            </div>

            <div className="landing-hero-art" aria-hidden="true">
              <div className="landing-orbit one" />
              <div className="landing-orbit two" />
              <img
                src={flakeprintLogo}
                alt="Flakeprint"
                style={{
                  width: '184px',
                  height: '184px',
                  borderRadius: '50%',
                  objectFit: 'cover',
                  position: 'relative',
                  zIndex: 2,
                  boxShadow: '0 16px 36px rgba(0, 0, 0, 0.35)',
                }}
              />
              <span className="landing-art-label">
                SAME-COMMIT
                <br />
                DETECTION / V0.3
              </span>
            </div>
          </section>

          <DeveloperStory
            onSkip={() => {
              document.getElementById('landing-capabilities')?.scrollIntoView({ behavior: 'smooth' });
            }}
          />

          <section id="landing-capabilities" className="shuffle-grid" aria-label="Flakeprint capabilities">
            <div className="shuffle-wrap">
              <div className="shuffle-back one" />
              <div className="shuffle-back two" />
              <article className="shuffle-card">
                <span className="landing-card-tag">M1–M2 · Core &amp; Action</span>
                <h2 className="landing-card-title">Same-Commit + Same-Settings Matching</h2>
                <p className="landing-card-body">
                  Isolates workflow, job, matrix leg, OS, and architecture via <code>settingsKey</code>. Redacts secrets and truncates error text before appending idempotent shards.
                </p>
              </article>
            </div>

            <div className="shuffle-wrap">
              <div className="shuffle-back one" />
              <div className="shuffle-back two" />
              <article className="shuffle-card">
                <span className="landing-card-tag">M6–M8 · PR &amp; Analytics</span>
                <h2 className="landing-card-title">Beta-Binomial Flake Score &amp; Snapshots</h2>
                <p className="landing-card-body">
                  Tracks 7/30/90-day failure rates, change-point detection, impact ranking, sticky PR comments, commit status policies, and monthly shard compaction.
                </p>
              </article>
            </div>

            <div className="shuffle-wrap">
              <div className="shuffle-back one" />
              <div className="shuffle-back two" />
              <article className="shuffle-card">
                <span className="landing-card-tag">M10–M12 · Governance &amp; Retry</span>
                <h2 className="landing-card-title">Quarantine, CODEOWNERS &amp; Smart Retry</h2>
                <p className="landing-card-body">
                  Enforces <code>.flakeprint/quarantine.yml</code> with expiry &amp; fingerprint guards, routes issues to CODEOWNERS, and runs <code>flakeprint retry</code> without hiding original failures.
                </p>
              </article>
            </div>

            <div className="shuffle-wrap">
              <div className="shuffle-back one" />
              <div className="shuffle-back two" />
              <article className="shuffle-card">
                <span className="landing-card-tag">M13–M15 · CLI &amp; Stress Testing</span>
                <h2 className="landing-card-title">Evidence Capsules &amp; Docker Stress</h2>
                <p className="landing-card-body">
                  Ships <code>flakeprint</code> CLI (<code>record</code>, <code>analyze</code>, <code>quarantine</code>, <code>stress</code>, <code>doctor</code>) plus reusable Docker matrix stress workflows.
                </p>
              </article>
            </div>
          </section>
        </div>
      </div>
    );
  }

  if (view === 'dark-landing') {
    return (
      <div className="dark-lime-shell">
        <header className="dark-lime-nav">
          <div className="brand-row" style={{ marginBottom: 0, padding: 0 }}>
            <img
              src={flakeprintLogo}
              alt="Flakeprint logo"
              style={{ width: '36px', height: '36px', borderRadius: '50%', objectFit: 'cover' }}
            />
            <span className="brand-name" style={{ color: '#f4f3ee' }}>
              Flakeprint
            </span>
          </div>

          <div className="landing-nav-links">
            <button type="button" className="slice-tab" onClick={() => setView('landing')}>
              <span>Light Landing</span>
            </button>
            <button type="button" className="slice-tab" onClick={() => setView('home')}>
              <span>Projects Home</span>
            </button>
            <button type="button" className="slice-tab" onClick={() => setView('quickstart')}>
              <span>Quickstart YAML</span>
            </button>
            <button type="button" className="slice-tab active" onClick={() => setView('home')}>
              <span>Open Dashboard</span>
            </button>
          </div>
        </header>

        <div className="landing-container">
          <section className="dark-hero-card">
            <div className="landing-hero-copy">
              <span className="landing-eyebrow">
                <span className="landing-eyebrow-dot" />
                FLAKEPRINT / BLACK + ELECTRIC LIME
              </span>
              <h1 className="landing-h1" style={{ color: '#f4f3ee' }}>
                Zero-infrastructure flaky test detection.
                <br />
                <em>Catch the flip before it wastes CI.</em>
              </h1>
              <p className="landing-lead" style={{ color: 'rgba(244, 243, 238, 0.8)' }}>
                Flakeprint runs after your tests, compares executions on the same commit with identical settings, and stores gzip NDJSON shards on your <code>flakeprint-data</code> branch.
              </p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px' }}>
                <button type="button" className="slice-tab" onClick={() => setView('home')}>
                  <span>Explore Tested Projects →</span>
                </button>
                <button type="button" className="slice-tab" onClick={() => setView('quickstart')}>
                  <span>Configure Action YAML</span>
                </button>
              </div>
            </div>

            <div className="landing-hero-art" aria-hidden="true">
              <div className="landing-orbit one" />
              <div className="landing-orbit two" />
              <img
                src={flakeprintLogo}
                alt="Flakeprint"
                style={{
                  width: '184px',
                  height: '184px',
                  borderRadius: '50%',
                  objectFit: 'cover',
                  position: 'relative',
                  zIndex: 2,
                  boxShadow: '0 16px 36px rgba(204, 255, 0, 0.22)',
                }}
              />
            </div>
          </section>

          <DeveloperStory
            onSkip={() => {
              document.getElementById('dark-capabilities')?.scrollIntoView({ behavior: 'smooth' });
            }}
          />

          <section id="dark-capabilities" className="shuffle-grid" aria-label="Flakeprint slice capabilities">
            <article className="slice-card">
              <span className="slice-tag">M1–M2 · Core &amp; Action</span>
              <h2 className="landing-card-title">Same-Commit + Same-Settings Matching</h2>
              <p className="slice-body">
                Isolates workflow, job, matrix leg, OS, and architecture via <code>settingsKey</code>. Redacts secrets before appending idempotent shards.
              </p>
            </article>

            <article className="slice-card">
              <span className="slice-tag">M6–M8 · PR &amp; Analytics</span>
              <h2 className="landing-card-title">Beta-Binomial Flake Score &amp; Snapshots</h2>
              <p className="slice-body">
                Tracks 7/30/90-day failure rates, change-point detection, sticky PR comments, commit status policies, and monthly shard compaction.
              </p>
            </article>

            <article className="slice-card">
              <span className="slice-tag">M10–M12 · Governance &amp; Retry</span>
              <h2 className="landing-card-title">Quarantine, CODEOWNERS &amp; Smart Retry</h2>
              <p className="slice-body">
                Enforces <code>.flakeprint/quarantine.yml</code> with expiry &amp; fingerprint guards, routes issues to CODEOWNERS, and runs <code>flakeprint retry</code>.
              </p>
            </article>

            <article className="slice-card">
              <span className="slice-tag">M13–M15 · CLI &amp; Stress Testing</span>
              <h2 className="landing-card-title">Evidence Capsules &amp; Docker Stress</h2>
              <p className="slice-body">
                Ships <code>flakeprint</code> CLI (<code>record</code>, <code>analyze</code>, <code>quarantine</code>, <code>stress</code>, <code>doctor</code>) plus Docker matrix stress workflows.
              </p>
            </article>
          </section>
        </div>
      </div>
    );
  }

  return (
    <div className="projector-shell">
      {/* Left Navigation Rail (Auto-shut / expand on hover) */}
      <aside className="left-rail">
        <div>
          <div className="brand-row">
            <div className="brand-cube" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
                <circle cx="5" cy="5" r="2" fill="#FFFFFF" />
                <circle cx="13" cy="5" r="2" fill="#FFFFFF" />
                <circle cx="5" cy="13" r="2" fill="#FFFFFF" />
                <circle cx="13" cy="13" r="2" fill="#FFFFFF" />
              </svg>
            </div>
            <span className="brand-name rail-label">Flakeprint</span>
          </div>

          <nav className="rail-nav" aria-label="Primary">
            <button
              type="button"
              className={`rail-btn${view === 'home' ? ' active' : ''}`}
              onClick={() => setView('home')}
              title="Home"
            >
              <span className="rail-icon" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                  <path d="M2 7L8 2L14 7V14H10V10H6V14H2V7Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
                </svg>
              </span>
              <span className="rail-label">Home</span>
            </button>
            {openedProjectId !== null && (
              <button
                type="button"
                className={`rail-btn${view === 'project' ? ' active' : ''}`}
                onClick={() => setView('project')}
                title="Project Overview"
              >
                <span className="rail-icon" aria-hidden="true">
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                    <rect x="2" y="2" width="5" height="5" rx="1" stroke="currentColor" strokeWidth="1.5" />
                    <rect x="9" y="2" width="5" height="5" rx="1" stroke="currentColor" strokeWidth="1.5" />
                    <rect x="2" y="9" width="5" height="5" rx="1" stroke="currentColor" strokeWidth="1.5" />
                    <rect x="9" y="9" width="5" height="5" rx="1" stroke="currentColor" strokeWidth="1.5" />
                  </svg>
                </span>
                <span className="rail-label">Project Overview</span>
              </button>
            )}
            <button
              type="button"
              className="rail-btn"
              onClick={() => setView('landing')}
              title="Landing Page"
            >
              <span className="rail-icon" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                  <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="1.5" />
                  <path d="M2 8H14M8 2C9.8 4 9.8 12 8 14C6.2 12 6.2 4 8 2Z" stroke="currentColor" strokeWidth="1.3" />
                </svg>
              </span>
              <span className="rail-label">Landing Page</span>
            </button>
            <button
              type="button"
              className="rail-btn"
              onClick={() => setView('dark-landing')}
              title="Dark Lime Page"
            >
              <span className="rail-icon" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                  <path d="M12.5 9.5A5 5 0 0 1 6.5 3.5A5.5 5.5 0 1 0 12.5 9.5Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
                </svg>
              </span>
              <span className="rail-label">Dark Lime Page</span>
            </button>
            <button
              type="button"
              className={`rail-btn${view === 'quickstart' ? ' active' : ''}`}
              onClick={() => setView('quickstart')}
              title="Quickstart YAML"
            >
              <span className="rail-icon" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                  <path d="M5 4L2 8L5 12M11 4L14 8L11 12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
              <span className="rail-label">Quickstart YAML</span>
            </button>
            <button
              type="button"
              className={`rail-btn${view === 'inputs' ? ' active' : ''}`}
              onClick={() => setView('inputs')}
              title="Action Inputs"
            >
              <span className="rail-icon" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                  <path d="M3 4H13M3 8H13M3 12H9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                </svg>
              </span>
              <span className="rail-label">Action Inputs</span>
            </button>
          </nav>

          <div className="spaces-block">
            <button
              type="button"
              className="spaces-collapsed-btn"
              title="Projects"
              aria-label="Projects"
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M2 4.5C2 3.67 2.67 3 3.5 3H6.2L7.6 4.5H12.5C13.33 4.5 14 5.17 14 6V11.5C14 12.33 13.33 13 12.5 13H3.5C2.67 13 2 12.33 2 11.5V4.5Z"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinejoin="round"
                />
              </svg>
            </button>

            <div className="spaces-expanded">
              <div className="spaces-head">
                <span>Projects</span>
                <span>{sidebarProjects.length}</span>
              </div>
              <div className="proj-controls-row">
                <button
                  type="button"
                  className="proj-dropdown-btn"
                  onClick={() => {
                    setProjFilterOpen(false);
                    setProjMenuOpen((o) => !o);
                  }}
                  aria-expanded={projMenuOpen}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {openedProjectId ? activeProject.name : 'Select project'}
                  </span>
                  <span>{projMenuOpen ? '⌃' : '⌄'}</span>
                </button>
                <button
                  type="button"
                  className={`proj-filter-btn${projFilter !== 'all' || projFilterOpen ? ' active' : ''}`}
                  onClick={() => {
                    setProjMenuOpen(false);
                    setProjFilterOpen((o) => !o);
                  }}
                  title="Filter projects"
                  aria-label="Filter projects"
                  aria-expanded={projFilterOpen}
                >
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path d="M2 4H14M4.5 8H11.5M6.5 12H9.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                  </svg>
                </button>
              </div>

              {projFilterOpen && (
                <div className="proj-dropdown-menu" role="menu" aria-label="Project filters">
                  {[
                    { id: 'all', label: 'All projects' },
                    { id: 'flaky', label: 'Has flaky tests' },
                    { id: 'broken', label: 'Has broken tests' },
                    { id: 'healthy', label: 'Healthy (90%+)' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={projFilter === opt.id}
                      className={`proj-dropdown-item${projFilter === opt.id ? ' selected' : ''}`}
                      onClick={() => {
                        setProjFilter(opt.id as 'all' | 'flaky' | 'broken' | 'healthy');
                        setProjFilterOpen(false);
                        setProjMenuOpen(true);
                      }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}

              {projMenuOpen && (
                <div className="proj-dropdown-menu" role="listbox" aria-label="Projects list">
                  {sidebarProjects.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      role="option"
                      aria-selected={openedProjectId === p.id}
                      className={`proj-dropdown-item${openedProjectId === p.id ? ' selected' : ''}`}
                      onClick={() => {
                        setProjMenuOpen(false);
                        openProjectOverview(p.id);
                      }}
                    >
                      {p.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        <button
          type="button"
          className="new-space-btn"
          onClick={() => setView('quickstart')}
          title="Add Workflow"
        >
          <span className="rail-icon" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path d="M8 3V13M3 8H13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </span>
          <span className="rail-label">Add Workflow</span>
        </button>
      </aside>

      {/* Center Stone Canvas */}
      <main className="center-canvas">
        <div className="top-utility">
          <div className="search-pill">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <circle cx="7" cy="7" r="5" stroke="#72757e" strokeWidth="1.5" />
              <path d="M11 11L14 14" stroke="#72757e" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                view === 'home'
                  ? 'Search tested projects or suites...'
                  : 'Search tests, settingsKey, or state...'
              }
              aria-label="Search"
            />
          </div>

          <button
            type="button"
            className="new-space-btn"
            style={{ width: 'auto', padding: '9px 18px' }}
            onClick={() => setView('quickstart')}
          >
            + Add Workflow
          </button>
        </div>

        {view === 'home' && (
          <>
            <div className="greeting-row">
              <div>
                <h1 className="greeting-title">Projects Home</h1>
                <div className="greeting-sub">
                  Select a project to inspect how Flakeprint classified its latest test runs
                </div>
              </div>
              <div className="quick-counters">
                <div className="counter-item">
                  <span className="counter-arrow">↗</span>
                  <span>
                    Projects<span className="counter-sup">({PROJECTS.length})</span>
                  </span>
                </div>
                <div className="counter-item">
                  <span className="counter-arrow">↗</span>
                  <span>
                    Shards<span className="counter-sup">(37)</span>
                  </span>
                </div>
              </div>
            </div>

            <h2 className="block-title">
              Tested Projects<span className="block-sup">({filteredProjects.length})</span>
            </h2>
            <div className="projects-2col">
              {filteredProjects.map((proj) => (
                <button
                  key={proj.id}
                  type="button"
                  className={`project-card ${proj.accent}`}
                  onClick={() => openProjectOverview(proj.id)}
                >
                  <div className="project-card-head">
                    <div>
                      <div className="project-card-name">{proj.name}</div>
                      <div className="project-card-suite">{proj.suite}</div>
                    </div>
                    <div className="card-big-num tabular">{proj.healthyRate}%</div>
                  </div>
                  <div className="project-metrics tabular">
                    <span>Flaky: {proj.confirmedFlaky + proj.suspectedFlaky}</span>
                    <span>Broken: {proj.broken}</span>
                    <span>Shards: {proj.shards}</span>
                    <span>Open Overview →</span>
                  </div>
                </button>
              ))}
            </div>

            <h2 className="block-title">
              Latest Cross-Project Findings<span className="block-sup">(3)</span>
            </h2>
            <div className="work-list">
              {STATE_SPECS.slice(0, 3).map((spec) => (
                <div
                  key={spec.id}
                  role="button"
                  tabIndex={0}
                  className="work-row"
                  onClick={() => openProjectOverview('flakeprint')}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') openProjectOverview('flakeprint');
                  }}
                >
                  <div className="work-row-top">
                    <div>
                      <div className="work-path">
                        {spec.label} · <code>{spec.sampleTest.settingsKey}</code>
                      </div>
                      <div className="work-title">{spec.sampleTest.name}</div>
                    </div>
                    <span className="work-meta tabular">{spec.sampleTest.evidence.length} runs</span>
                    <span className="work-meta">View →</span>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        {view === 'project' && openedProjectId !== null && (
          <>
            <div style={{ marginBottom: '12px' }}>
              <button
                type="button"
                className="tab-pill"
                style={{ background: 'var(--bg-white)', border: '1px solid var(--border)', color: 'var(--ink)' }}
                onClick={goBackToHome}
              >
                ← Back to Projects
              </button>
            </div>

            <div className="greeting-row">
              <div>
                <h1 className="greeting-title">{activeProject.name} Overview</h1>
                <div className="greeting-sub">
                  {activeProject.suite} · Branch: <code>{activeProject.branch}</code>
                </div>
              </div>

              <div className="quick-counters">
                <div className="counter-item">
                  <span className="counter-arrow">↗</span>
                  <span>
                    Shards<span className="counter-sup">({activeProject.shards})</span>
                  </span>
                </div>
                <div className="counter-item">
                  <span className="counter-arrow">↗</span>
                  <span>
                    Tests<span className="counter-sup">(47)</span>
                  </span>
                </div>
              </div>
            </div>

            <h2 className="block-title">
              Same-Commit Flakes<span className="block-sup">(2)</span>
            </h2>
            <div className="cards-3">
              <button
                type="button"
                className={`metric-card${expandedId === 'confirmed-flaky' ? ' selected' : ''}`}
                onClick={() => setExpandedId('confirmed-flaky')}
              >
                <div className="card-kicker">Confirmed flaky · Sample run</div>
                <div className="card-main-row">
                  <div className="card-name">checkout.test.ts</div>
                  <div className="card-big-num tabular">50%</div>
                </div>
                <div className="card-foot-pill tabular">FAIL #1 → PASS #2</div>
              </button>

              <button
                type="button"
                className={`metric-card lime${expandedId === 'suspected-flaky' ? ' selected' : ''}`}
                onClick={() => setExpandedId('suspected-flaky')}
              >
                <div className="card-kicker">Suspected flaky · Surefire</div>
                <div className="card-main-row">
                  <div className="card-name">SessionStoreTest</div>
                  <div className="card-big-num tabular">1×</div>
                </div>
                <div className="card-foot-pill tabular">Intra-run retry</div>
              </button>

              <div className="metric-card" style={{ cursor: 'default' }}>
                <div className="card-kicker">Retry overhead · Current commit</div>
                <div className="card-main-row">
                  <div className="card-name">CI time wasted</div>
                  <div className="card-big-num tabular">3m 40s</div>
                </div>
                <div className="card-foot-pill tabular">Across 2 shards</div>
              </div>
            </div>

            <h2 className="block-title">
              Tracked States<span className="block-sup">(3)</span>
            </h2>
            <div className="cards-3">
              <button
                type="button"
                className={`metric-card pink${expandedId === 'new-failure' ? ' selected' : ''}`}
                onClick={() => setExpandedId('new-failure')}
              >
                <div className="card-kicker">New failure</div>
                <div className="card-main-row">
                  <div className="card-name">parser.test.ts</div>
                  <div className="card-big-num tabular">1×</div>
                </div>
                <div className="card-foot-pill tabular">Needs re-run</div>
              </button>

              <button
                type="button"
                className={`metric-card${expandedId === 'broken' ? ' selected' : ''}`}
                onClick={() => setExpandedId('broken')}
              >
                <div className="card-kicker">Broken</div>
                <div className="card-main-row">
                  <div className="card-name">auth.test.ts</div>
                  <div className="card-big-num tabular">3×</div>
                </div>
                <div className="card-foot-pill tabular">broken-min-runs: 2</div>
              </button>

              <button
                type="button"
                className={`metric-card${expandedId === 'recovering' ? ' selected' : ''}`}
                onClick={() => setExpandedId('recovering')}
              >
                <div className="card-kicker">Recovering</div>
                <div className="card-main-row">
                  <div className="card-name">shard.test.ts</div>
                  <div className="card-big-num tabular">2/5</div>
                </div>
                <div className="card-foot-pill tabular">recovery-runs: 5</div>
              </button>
            </div>

            <div className="work-head">
              <h2 className="block-title" style={{ margin: 0 }}>
                Commit Findings<span className="block-sup">({filteredFindings.length})</span>
              </h2>
              <div className="tab-pills">
                <button
                  type="button"
                  className={`tab-pill${filter === 'all' ? ' active' : ''}`}
                  onClick={() => setFilter('all')}
                >
                  <span>All</span>
                  <span className="count-badge tabular">{STATE_SPECS.length}</span>
                </button>
                {STATE_SPECS.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className={`tab-pill${filter === s.id ? ' active' : ''}`}
                    onClick={() => setFilter(s.id)}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="work-list">
              {filteredFindings.map((spec) => {
                const isOpen = expandedId === spec.id;
                return (
                  <div
                    key={spec.id}
                    role="button"
                    tabIndex={0}
                    className={`work-row${isOpen ? ' open' : ''}`}
                    onClick={() => setExpandedId(isOpen ? null : spec.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        setExpandedId(isOpen ? null : spec.id);
                      }
                    }}
                  >
                    <div className="work-row-top">
                      <div>
                        <div className="work-path">
                          {spec.label} · <code>{spec.sampleTest.settingsKey}</code>
                        </div>
                        <div className="work-title">{spec.sampleTest.name}</div>
                      </div>
                      <span className="work-meta tabular">
                        {spec.sampleTest.evidence.length} runs
                      </span>
                      <span className="work-meta">
                        <code>{spec.sampleTest.evidence[0]?.sha}</code>
                      </span>
                    </div>

                    {isOpen && (
                      <div className="evidence-expand">
                        <div style={{ fontSize: '12.5px', color: 'var(--ink-muted)' }}>
                          {spec.sampleTest.explanation}
                        </div>
                        <table className="ev-table">
                          <thead>
                            <tr>
                              <th>Outcome</th>
                              <th>Run / Attempt</th>
                              <th>Relation</th>
                              <th>Commit</th>
                              <th>Fingerprint</th>
                            </tr>
                          </thead>
                          <tbody>
                            {spec.sampleTest.evidence.map((ev, i) => (
                              <tr key={`${ev.runId}-${ev.runAttempt}-${i}`}>
                                <td>
                                  <strong>{ev.outcome}</strong>
                                </td>
                                <td className="tabular">
                                  run {ev.runId} #{ev.runAttempt}
                                </td>
                                <td>{ev.relation}</td>
                                <td>
                                  <code>{ev.sha}</code>
                                </td>
                                <td>
                                  <code>{ev.fingerprint}</code>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}

        {view === 'quickstart' && (
          <section className="panel-white">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 className="block-title" style={{ margin: 0 }}>
                Add Flakeprint to GitHub Actions
              </h2>
              <button type="button" className="tab-pill active" onClick={copyYaml}>
                {copied ? 'Copied YAML' : 'Copy YAML'}
              </button>
            </div>
            <div className="yaml-grid">
              <div>
                <div className="field-group">
                  <label className="field-label" htmlFor="pr-results">
                    JUnit XML glob (results)
                  </label>
                  <input
                    id="pr-results"
                    className="field-input"
                    value={resultsGlob}
                    onChange={(e) => setResultsGlob(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="pr-mode">
                    Mode
                  </label>
                  <select
                    id="pr-mode"
                    className="field-select"
                    value={mode}
                    onChange={(e) => setMode(e.target.value as 'both' | 'record' | 'analyze')}
                  >
                    <option value="both">both</option>
                    <option value="record">record</option>
                    <option value="analyze">analyze</option>
                  </select>
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="pr-branch">
                    Data branch
                  </label>
                  <input
                    id="pr-branch"
                    className="field-input"
                    value={dataBranch}
                    onChange={(e) => setDataBranch(e.target.value)}
                  />
                </div>
              </div>
              <pre className="yaml-pre">
                <code>{yamlSnippet}</code>
              </pre>
            </div>
          </section>
        )}

        {view === 'inputs' && (
          <section className="panel-white">
            <h2 className="block-title">Action Inputs (14)</h2>
            <table className="ev-table">
              <thead>
                <tr>
                  <th>Input</th>
                  <th>Default</th>
                  <th>Purpose</th>
                </tr>
              </thead>
              <tbody>
                {ACTION_INPUTS.map((inp) => (
                  <tr key={inp.name}>
                    <td>
                      <code>{inp.name}</code>
                    </td>
                    <td>
                      <code>{inp.defaultVal}</code>
                    </td>
                    <td>{inp.purpose}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
      </main>

      {/* Right Sidebar: Scoped by Route (Home vs Project Overview) */}
      <aside className="right-rail">
        {view === 'home' ? (
          <>
            <h2 className="global-header">Global Activities</h2>

            <div className="kpi-black" tabIndex={0}>
              <div className="kpi-top">
                <div>
                  <div className="kpi-label">Total Projects</div>
                  <div className="kpi-num tabular">{PROJECTS.length}</div>
                  <div className="kpi-sub">{PROJECTS.length} active repositories</div>
                </div>
                <span
                  style={{
                    fontSize: '11px',
                    fontWeight: 700,
                    padding: '4px 10px',
                    borderRadius: '999px',
                    background: 'rgba(255,255,255,0.14)',
                  }}
                >
                  Active
                </span>
              </div>
              <div className="stat-expand">
                <div className="stat-big-value tabular">{PROJECTS.length} / {PROJECTS.length}</div>
                <div className="stat-detail-note">4 flaky · 2 broken across all repos</div>
              </div>
            </div>

            <div className="kpi-lime" tabIndex={0}>
              <div className="kpi-top">
                <div>
                  <div className="kpi-label">Global Health</div>
                  <div className="kpi-num tabular">90.3%</div>
                  <div className="kpi-sub">Across 37 tracked shards</div>
                </div>
                <span
                  style={{
                    fontSize: '11px',
                    fontWeight: 700,
                    padding: '4px 10px',
                    borderRadius: '999px',
                    background: 'rgba(20,20,20,0.1)',
                  }}
                >
                  +2.4%
                </span>
              </div>
              <div className="stat-expand">
                <div className="stat-big-value tabular">90.3%</div>
                <div className="stat-detail-note">37 shards analyzed · +2.4% vs prior run</div>
              </div>
            </div>

            <div className="feed-card">
              <div className="feed-title">Recent Failures</div>
              <div className="feed-row">
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                  <span className="rose-badge">Flaky</span>
                  <span className="feed-name">checkout.test.ts · flakeprint</span>
                </div>
                <span className="feed-time">5m ago</span>
              </div>
              <div className="feed-row">
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                  <span className="rose-badge">Broken</span>
                  <span className="feed-name">auth.test.ts · flakeprint-demo</span>
                </div>
                <span className="feed-time">18m ago</span>
              </div>
              <div className="feed-row">
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                  <span className="rose-badge">New</span>
                  <span className="feed-name">rateLimit.spec · api-gateway</span>
                </div>
                <span className="feed-time">1h ago</span>
              </div>
            </div>

            <div className="feed-card">
              <div className="feed-title">Active Contributors</div>
              <div className="contrib-row">
                <div className="contrib-avatar">RS</div>
                <div>
                  <div style={{ fontSize: '12.5px', fontWeight: 600 }}>@raunaksahahere</div>
                  <div style={{ fontSize: '11px', color: 'var(--ink-muted)' }}>Maintainer · 4 projects</div>
                </div>
              </div>
              <div className="contrib-row">
                <div className="contrib-avatar">FP</div>
                <div>
                  <div style={{ fontSize: '12.5px', fontWeight: 600 }}>@flakeprint-bot</div>
                  <div style={{ fontSize: '11px', color: 'var(--ink-muted)' }}>Shard writer · flakeprint-data</div>
                </div>
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="stat-card lime" tabIndex={0}>
              <div className="stat-card-top">
                <div className="stat-left">
                  <svg width="46" height="30" viewBox="0 0 46 30" fill="none" aria-hidden="true">
                    <path
                      d="M2 22L9 8L17 20L25 10L33 24L43 6"
                      stroke="#161a1d"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                  <div>
                    <div className="stat-label">Healthy rate</div>
                    <div className="stat-sub tabular">89% (42/47)</div>
                  </div>
                </div>
                <span className="stat-delta tabular">+3%</span>
              </div>
              <div className="stat-expand">
                <div className="stat-big-value tabular">89.4%</div>
                <div className="stat-detail-note">42 healthy tests · 5 flagged on commit</div>
              </div>
            </div>

            <div className="stat-card pink" tabIndex={0}>
              <div className="stat-card-top">
                <div className="stat-left">
                  <svg width="46" height="46" viewBox="0 0 46 46" fill="none" aria-hidden="true">
                    <circle cx="23" cy="23" r="17" stroke="rgba(255,255,255,0.16)" strokeWidth="6" strokeDasharray="3 3" />
                    <circle cx="23" cy="23" r="17" stroke="#ffffff" strokeWidth="6" strokeDasharray="44 64" strokeLinecap="butt" />
                  </svg>
                  <div>
                    <div className="stat-label">Recovery streak</div>
                    <div className="stat-sub tabular">40% (2/5 runs)</div>
                  </div>
                </div>
                <span className="stat-delta tabular">+7%</span>
              </div>
              <div className="stat-expand">
                <div className="stat-big-value tabular">2 / 5 runs</div>
                <div className="stat-detail-note">3 more consecutive passes needed for healthy</div>
              </div>
            </div>

            <div className="activity-box">
              <div className="activity-head">
                <span style={{ fontSize: '16px', fontWeight: 600 }}>Attempt activity</span>
                <span style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>Sample runs</span>
              </div>

              <div className="days-row">
                {ATTEMPT_DAYS.map((d, idx) => (
                  <button
                    key={d.num}
                    type="button"
                    className={`day-btn${activeDayIdx === idx ? ' active' : ''}`}
                    onClick={() => setActiveDayIdx(idx)}
                  >
                    <div className="day-k">{d.label}</div>
                    <div className="day-v tabular">{d.num}</div>
                  </button>
                ))}
              </div>

              <div className="bars-stage">
                <div className="bars-cols">
                  {ATTEMPT_DAYS.map((d, idx) => (
                    <div key={d.num} className="bar-col">
                      <div
                        className={`bar-seg${d.c1 === 'striped' ? ' bar-striped' : ''}`}
                        style={{
                          height: `${d.h1}px`,
                          background: d.c1 === 'striped' ? undefined : d.c1,
                          opacity: activeDayIdx === idx ? 1 : 0.72,
                        }}
                      />
                      <div
                        className="bar-seg"
                        style={{
                          height: `${d.h2}px`,
                          background: d.c2,
                          opacity: activeDayIdx === idx ? 1 : 0.72,
                        }}
                      />
                    </div>
                  ))}
                </div>
                <div className="chart-tooltip">{ATTEMPT_DAYS[activeDayIdx].tip}</div>
              </div>
            </div>

            <div style={{ marginTop: 'auto', paddingTop: '8px' }}>
              <div style={{ fontSize: '13px', fontWeight: 600 }}>Attempts compared:</div>
              <div className="tabular" style={{ fontSize: '13px', color: 'var(--ink-muted)' }}>
                {activeProject.shards} shards on {activeProject.branch}
              </div>
            </div>
          </>
        )}
      </aside>
    </div>
  );
}

export default App;
