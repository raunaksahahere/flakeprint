import { useState } from 'react';
import { ACTION_INPUTS, STATE_SPECS, type FlakeState } from './data/flakeprintData';

type NavTab = 'overview' | 'findings' | 'quickstart' | 'inputs';

const RUN_TIMELINE = [
  { label: 'Attempt', num: '#1', detail: 'demo/test/checkout.test.ts failed (fp_9a4c2e1b)', badge: 'FAIL' },
  { label: 'Attempt', num: '#2', detail: 'Same commit retry passed → Confirmed flaky', badge: 'PASS' },
  { label: 'Attempt', num: '#3', detail: 'SessionStoreTest passed after Surefire retry', badge: 'SUSPECTED' },
  { label: 'Attempt', num: '#4', detail: 'parser.test.ts failed once on new commit', badge: 'NEW' },
  { label: 'Attempt', num: '#5', detail: 'auth.test.ts failed 3 consecutive runs', badge: 'BROKEN' },
  { label: 'Attempt', num: '#6', detail: 'shard.test.ts 2/5 recovery passes', badge: 'RECOVERING' },
  { label: 'Attempt', num: '#7', detail: '42 healthy tests verified across matrix', badge: 'HEALTHY' },
];

export function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [selectedState, setSelectedState] = useState<FlakeState>('confirmed-flaky');
  const [selectedRunIdx, setSelectedRunIdx] = useState(1);

  // Quickstart YAML builder state
  const [resultsGlob, setResultsGlob] = useState('**/junit*.xml');
  const [mode, setMode] = useState<'both' | 'record' | 'analyze'>('both');
  const [dataBranch, setDataBranch] = useState('flakeprint-data');
  const [copied, setCopied] = useState(false);

  const activeFinding = STATE_SPECS.find((s) => s.id === selectedState) ?? STATE_SPECS[0];
  const activeRun = RUN_TIMELINE[selectedRunIdx] ?? RUN_TIMELINE[1];

  const yamlSnippet = [
    'permissions:',
    '  contents: write   # push history to flakeprint-data',
    '  actions: read     # optional: exact job links',
    '',
    'steps:',
    '  - uses: actions/checkout@v7',
    '  - id: tests',
    '    run: npm test',
    '  - uses: raunaksahahere/flakeprint@v0',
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

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-top">
          <div className="workspace-pill">
            <div className="workspace-avatar">FP</div>
            <div className="workspace-meta">
              <div className="workspace-name">Flakeprint</div>
              <div className="workspace-sub">flakeprint-data · v0.x</div>
            </div>
          </div>

          <nav className="nav-group" aria-label="Dashboard navigation">
            <button
              type="button"
              className={`nav-item${activeTab === 'overview' ? ' active' : ''}`}
              onClick={() => setActiveTab('overview')}
            >
              <span>Overview</span>
            </button>
            <button
              type="button"
              className={`nav-item${activeTab === 'findings' ? ' active' : ''}`}
              onClick={() => setActiveTab('findings')}
            >
              <span>Decision Rules &amp; Findings</span>
            </button>
            <button
              type="button"
              className={`nav-item${activeTab === 'quickstart' ? ' active' : ''}`}
              onClick={() => setActiveTab('quickstart')}
            >
              <span>Workflow Quickstart</span>
            </button>
            <button
              type="button"
              className={`nav-item${activeTab === 'inputs' ? ' active' : ''}`}
              onClick={() => setActiveTab('inputs')}
            >
              <span>Action Inputs (14)</span>
            </button>
          </nav>

          <div>
            <div className="sidebar-section-head">
              <span>Tracked Contexts</span>
            </div>
            <div className="nav-group">
              <div className="nav-item" style={{ cursor: 'default' }}>
                <span className="suite-dot" style={{ background: '#6c5ce7' }} />
                <span>ci.yml · unit</span>
              </div>
              <div className="nav-item" style={{ cursor: 'default' }}>
                <span className="suite-dot" style={{ background: '#14b8a6' }} />
                <span>ci.yml · e2e</span>
              </div>
              <div className="nav-item" style={{ cursor: 'default' }}>
                <span className="suite-dot" style={{ background: '#f59e0b' }} />
                <span>flakeprint-demo.yml</span>
              </div>
            </div>
          </div>
        </div>

        <div className="sidebar-promo">
          <div className="promo-title">Zero-infra GitHub Action</div>
          <p className="promo-desc">
            History stays on your <code>flakeprint-data</code> branch as gzip NDJSON shards. No external database required.
          </p>
          <button
            type="button"
            className="promo-btn"
            onClick={() => setActiveTab('quickstart')}
          >
            Configure Action YAML
          </button>
        </div>
      </aside>

      <main className="main-area">
        <header className="hero-header">
          <div className="hero-date">GitHub Actions · Same-Commit Flaky Test Detection</div>
          <h1 className="hero-title">Flakeprint Workspace</h1>
          <div className="hero-row">
            <p className="hero-gradient-sub">
              Tests that fail, then pass on unchanged code.
            </p>
            <div className="action-pills">
              <button
                type="button"
                className="pill-btn primary"
                onClick={() => setActiveTab('quickstart')}
              >
                Add to Workflow
              </button>
              <button
                type="button"
                className="pill-btn"
                onClick={() => setActiveTab('findings')}
              >
                Inspect 5 States
              </button>
              <button
                type="button"
                className="pill-btn"
                onClick={() => setActiveTab('inputs')}
              >
                Action Inputs
              </button>
              <a
                className="pill-btn"
                href="https://github.com/raunaksahahere/flakeprint"
                target="_blank"
                rel="noreferrer"
              >
                GitHub Repo
              </a>
            </div>
          </div>
        </header>

        {(activeTab === 'overview' || activeTab === 'findings') && (
          <div className="bento-grid">
            <div className="bento-col">
              <section className="card card-elevated" aria-label="Sample Findings">
                <div className="card-head">
                  <div className="card-title-wrap">
                    <h2 className="card-title">Same-Commit Findings</h2>
                    <span className="card-sub-badge">Sample run</span>
                  </div>
                  <span className="tabular" style={{ fontSize: '12px', color: 'var(--ink-secondary)' }}>
                    9 attempts compared
                  </span>
                </div>

                {STATE_SPECS.map((spec) => {
                  const isSelected = spec.id === selectedState;
                  const pillClass =
                    spec.id === 'confirmed-flaky'
                      ? 'pill-confirmed'
                      : spec.id === 'suspected-flaky'
                        ? 'pill-suspected'
                        : spec.id === 'broken'
                          ? 'pill-broken'
                          : spec.id === 'new-failure'
                            ? 'pill-new'
                            : 'pill-recovering';

                  return (
                    <div key={spec.id} className="state-group">
                      <div className="group-header">
                        <span className={`group-pill ${pillClass}`}>{spec.label}</span>
                        <span style={{ fontSize: '11.5px', color: 'var(--ink-tertiary)' }}>
                          {spec.sampleTest.evidence.length} evidence
                        </span>
                      </div>
                      <div
                        role="button"
                        tabIndex={0}
                        className={`finding-row${isSelected ? ' selected' : ''}`}
                        onClick={() => setSelectedState(spec.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') setSelectedState(spec.id);
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div className="finding-name">{spec.sampleTest.name}</div>
                          <div className="finding-file">
                            <code>{spec.sampleTest.settingsKey}</code>
                          </div>
                        </div>
                        <span
                          className={`confidence-chip ${
                            spec.sampleTest.confidence === 'high' ? 'conf-high' : 'conf-medium'
                          }`}
                        >
                          {spec.sampleTest.confidence}
                        </span>
                        <span className="run-meta tabular">
                          {spec.sampleTest.evidence.map((e) => `${e.outcome} #${e.runAttempt}`).join(' · ')}
                        </span>
                      </div>
                    </div>
                  );
                })}

                <div className="evidence-box">
                  <div className="evidence-title">
                    Selected Rule · {activeFinding.label} ({activeFinding.id})
                  </div>
                  <p className="evidence-desc">{activeFinding.sampleTest.explanation}</p>
                  <table className="mini-table">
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
                      {activeFinding.sampleTest.evidence.map((ev, i) => (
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
              </section>

              <section className="card" aria-label="Sample Commit Health">
                <div className="card-head">
                  <h2 className="card-title">Commit Health &amp; Thresholds</h2>
                  <span className="card-sub-badge">Sample counts</span>
                </div>

                <div className="goal-row">
                  <div>
                    <div className="goal-title">Healthy tests on commit</div>
                    <div className="goal-sub">42 healthy of 47 total tests</div>
                  </div>
                  <div className="bar-track">
                    <div className="bar-fill" style={{ width: '89%', background: '#14b8a6' }} />
                  </div>
                  <div className="goal-pct tabular">89%</div>
                </div>

                <div className="goal-row">
                  <div>
                    <div className="goal-title">Recovery streak progress</div>
                    <div className="goal-sub">2 of 5 consecutive passes (recovery-runs: 5)</div>
                  </div>
                  <div className="bar-track">
                    <div className="bar-fill" style={{ width: '40%', background: '#f59e0b' }} />
                  </div>
                  <div className="goal-pct tabular">40%</div>
                </div>

                <div className="goal-row">
                  <div>
                    <div className="goal-title">Same-settings comparison coverage</div>
                    <div className="goal-sub">Matrix &amp; OS legs isolated by settingsKey</div>
                  </div>
                  <div className="bar-track">
                    <div className="bar-fill" style={{ width: '100%', background: '#6c5ce7' }} />
                  </div>
                  <div className="goal-pct tabular">100%</div>
                </div>
              </section>
            </div>

            <div className="bento-col">
              <section className="card" aria-label="Monorepo Packages">
                <div className="card-head">
                  <h2 className="card-title">Repository Modules</h2>
                  <span style={{ fontSize: '12px', color: 'var(--ink-tertiary)' }}>Monorepo</span>
                </div>
                <div className="projects-grid">
                  <button type="button" className="project-tile" onClick={() => setActiveTab('findings')}>
                    <div className="project-icon" style={{ background: 'linear-gradient(135deg, #6366f1, #8b5cf6)' }}>
                      C
                    </div>
                    <div>
                      <div className="project-name">packages/core</div>
                      <div className="project-sub">Parser &amp; classifier</div>
                    </div>
                  </button>
                  <button type="button" className="project-tile" onClick={() => setActiveTab('quickstart')}>
                    <div className="project-icon" style={{ background: 'linear-gradient(135deg, #14b8a6, #0d9488)' }}>
                      A
                    </div>
                    <div>
                      <div className="project-name">packages/action</div>
                      <div className="project-sub">GitHub Action bundle</div>
                    </div>
                  </button>
                  <button type="button" className="project-tile" onClick={() => setActiveTab('overview')}>
                    <div className="project-icon" style={{ background: 'linear-gradient(135deg, #a855f7, #ec4899)' }}>
                      W
                    </div>
                    <div>
                      <div className="project-name">apps/web</div>
                      <div className="project-sub">Next.js dashboard</div>
                    </div>
                  </button>
                  <button type="button" className="project-tile" onClick={() => setActiveTab('inputs')}>
                    <div className="project-icon" style={{ background: 'linear-gradient(135deg, #3b82f6, #6366f1)' }}>
                      D
                    </div>
                    <div>
                      <div className="project-name">demo/</div>
                      <div className="project-sub">Deterministic suite</div>
                    </div>
                  </button>
                </div>
              </section>

              <section className="card" aria-label="Attempt Timeline">
                <div className="card-head">
                  <h2 className="card-title">Attempt Timeline</h2>
                  <span className="card-sub-badge">Sample</span>
                </div>
                <div className="timeline-strip">
                  {RUN_TIMELINE.map((item, idx) => (
                    <button
                      key={item.num}
                      type="button"
                      className={`day-pill${selectedRunIdx === idx ? ' active' : ''}`}
                      onClick={() => setSelectedRunIdx(idx)}
                    >
                      <div className="day-k">{item.label}</div>
                      <div className="day-v tabular">{item.num}</div>
                    </button>
                  ))}
                </div>
                <div className="timeline-detail">
                  <div>
                    <div style={{ fontWeight: 600, fontSize: '13px' }}>{activeRun.detail}</div>
                    <div style={{ fontSize: '11.5px', color: 'var(--ink-secondary)', marginTop: '2px' }}>
                      Shard: <code>runs/YYYY/MM/&lt;sha&gt;/&lt;run_id&gt;-&lt;attempt&gt;-&lt;jobKey&gt;.ndjson.gz</code>
                    </div>
                  </div>
                  <span className="card-sub-badge">{activeRun.badge}</span>
                </div>
              </section>

              <section className="card" aria-label="Privacy & Security">
                <div className="card-head">
                  <h2 className="card-title">Privacy &amp; Security</h2>
                </div>
                <div className="check-row">
                  <span>Secrets redacted and error text truncated before storage</span>
                  <span className="card-sub-badge">Active</span>
                </div>
                <div className="check-row">
                  <span>Git token passed via env HTTP header, never in URLs</span>
                  <span className="card-sub-badge">Active</span>
                </div>
                <div className="check-row">
                  <span>Pull requests from forks run read-only</span>
                  <span className="card-sub-badge">Active</span>
                </div>
                <div className="check-row">
                  <span>Read-only GitHub App (Actions, Contents, Metadata)</span>
                  <span className="card-sub-badge">Active</span>
                </div>
              </section>
            </div>
          </div>
        )}

        {activeTab === 'quickstart' && (
          <section className="card card-elevated yaml-card" aria-label="Workflow Quickstart">
            <div className="card-head">
              <div className="card-title-wrap">
                <h2 className="card-title">Add Flakeprint to GitHub Actions</h2>
                <span className="card-sub-badge">raunaksahahere/flakeprint@v0</span>
              </div>
              <button type="button" className="pill-btn primary" onClick={copyYaml}>
                {copied ? 'Copied YAML' : 'Copy YAML'}
              </button>
            </div>

            <div className="yaml-grid">
              <div>
                <div className="field-group">
                  <label className="field-label" htmlFor="p-results">
                    JUnit XML glob (results)
                  </label>
                  <input
                    id="p-results"
                    className="field-input"
                    value={resultsGlob}
                    onChange={(e) => setResultsGlob(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="p-mode">
                    Mode
                  </label>
                  <select
                    id="p-mode"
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
                  <label className="field-label" htmlFor="p-branch">
                    Data branch
                  </label>
                  <input
                    id="p-branch"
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

        {activeTab === 'inputs' && (
          <section className="card card-elevated" aria-label="Action Inputs">
            <div className="card-head">
              <h2 className="card-title">Action Inputs Reference</h2>
              <span className="card-sub-badge">14 inputs</span>
            </div>
            <table className="mini-table">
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
    </div>
  );
}

export default App;
