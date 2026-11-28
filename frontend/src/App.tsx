import { useState } from 'react';
import { DecisionExplorer } from './components/DecisionExplorer';
import { ArrowRightIcon } from './components/Icons';
import { QuickstartBuilder } from './components/QuickstartBuilder';
import { ACTION_INPUTS, STATE_SPECS, type FlakeState } from './data/flakeprintData';

const SAMPLE_COUNTS = [
  { label: 'Confirmed flaky', value: 1, highlight: true },
  { label: 'Suspected flaky', value: 1, highlight: false },
  { label: 'New failure', value: 1, highlight: false },
  { label: 'Broken', value: 1, highlight: false },
  { label: 'Recovering', value: 1, highlight: false },
  { label: 'Healthy', value: 42, highlight: false },
  { label: 'Attempts compared', value: 9, highlight: false },
];

export function App() {
  const [filter, setFilter] = useState<'all' | FlakeState>('all');

  const visibleFindings =
    filter === 'all' ? STATE_SPECS : STATE_SPECS.filter((s) => s.id === filter);

  return (
    <div>
      <header className="topbar">
        <div className="container topbar-inner">
          <a href="#top" className="brand">
            <span className="brand-mark" aria-hidden="true" />
            <span>Flakeprint</span>
          </a>

          <nav className="nav-links" aria-label="Primary navigation">
            <a href="#rules">
              <span className="nav-folio">01</span>
              <span>Decision rules</span>
            </a>
            <a href="#report">
              <span className="nav-folio">02</span>
              <span>Sample report</span>
            </a>
            <a href="#quickstart">
              <span className="nav-folio">03</span>
              <span>Quickstart</span>
            </a>
            <a href="#architecture">
              <span className="nav-folio">04</span>
              <span>Architecture</span>
            </a>
          </nav>

          <a
            className="nav-cta"
            href="https://github.com/raunaksahahere/flakeprint"
            target="_blank"
            rel="noreferrer"
          >
            <span>GitHub</span>
            <ArrowRightIcon />
          </a>
        </div>
      </header>

      <main id="top">
        <section className="hero">
          <div className="container hero-grid">
            <div className="hero-main">
              <div className="folio-tag">
                <span className="folio-num">00</span>
                <span>GitHub Action · v0.x</span>
              </div>
              <h1 className="hero-title">
                Tests that fail, then pass on unchanged code.
              </h1>
              <p className="hero-lead">
                Flakeprint runs after your tests in GitHub Actions, compares executions of the same test on the same commit with the same settings, and stores history on a <code>flakeprint-data</code> branch in your repository.
              </p>
              <div className="hero-actions">
                <a href="#rules" className="btn-primary">
                  <span>Inspect decision rules</span>
                  <ArrowRightIcon />
                </a>
                <a href="#quickstart" className="btn-secondary">
                  <span>Configure workflow YAML</span>
                </a>
              </div>
            </div>

            <aside className="hero-aside" aria-label="Core properties">
              <div className="aside-cell">
                <div className="aside-k">Storage</div>
                <div className="aside-v">
                  Gzip NDJSON shards on <code>flakeprint-data</code>. No external database.
                </div>
              </div>
              <div className="aside-cell">
                <div className="aside-k">Comparison scope</div>
                <div className="aside-v">
                  Same commit SHA, workflow file, job, matrix leg, runner OS, and settings.
                </div>
              </div>
              <div className="aside-cell">
                <div className="aside-k">Privacy</div>
                <div className="aside-v">
                  Secrets redacted and error text truncated before any shard is written.
                </div>
              </div>
              <div className="aside-cell">
                <div className="aside-k">Dashboard access</div>
                <div className="aside-v">
                  Read-only GitHub App scoped to Actions, Contents, and Metadata.
                </div>
              </div>
            </aside>
          </div>
        </section>

        <section id="rules" className="section section-alt">
          <div className="container">
            <div className="section-header">
              <div className="section-folio">
                <span className="section-num">01</span>
                <span className="section-kicker">Decision rules</span>
              </div>
              <div>
                <h2 className="section-title">How Flakeprint decides</h2>
                <p className="section-desc">
                  Results from a different commit or different settings are shown for context, but never count as flakiness evidence. Select a state to inspect a sample finding and its evidence table.
                </p>
              </div>
            </div>

            <DecisionExplorer />
          </div>
        </section>

        <section id="report" className="section">
          <div className="container">
            <div className="section-header">
              <div className="section-folio">
                <span className="section-num">02</span>
                <span className="section-kicker">Sample report</span>
              </div>
              <div>
                <h2 className="section-title">Commit report structure</h2>
                <p className="section-desc">
                  Sample summary counts and findings matching the <code>AnalysisReport</code> structure in <code>@flakeprint/core</code>.
                </p>
              </div>
            </div>

            <div className="counts-grid" aria-label="Sample commit counts">
              {SAMPLE_COUNTS.map((item) => (
                <div key={item.label} className="count-cell">
                  <div className={`count-val tabular${item.highlight ? ' highlight' : ''}`}>
                    {item.value}
                  </div>
                  <div className="count-label">{item.label}</div>
                </div>
              ))}
            </div>

            <div className="filter-bar">
              <div className="filter-tabs" role="group" aria-label="Filter sample findings">
                <button
                  type="button"
                  className={`filter-tab${filter === 'all' ? ' active' : ''}`}
                  onClick={() => setFilter('all')}
                >
                  All ({STATE_SPECS.length})
                </button>
                {STATE_SPECS.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className={`filter-tab${filter === s.id ? ' active' : ''}`}
                    onClick={() => setFilter(s.id)}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
              <span className="sample-tag">Sample data</span>
            </div>

            <div className="table-wrap">
              <table className="swiss-table">
                <thead>
                  <tr>
                    <th>State</th>
                    <th>Test</th>
                    <th>Settings key</th>
                    <th>Fingerprint</th>
                    <th>Evidence</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleFindings.map((spec) => (
                    <tr key={spec.id}>
                      <td>
                        <span className={`outcome-pill ${spec.id === 'confirmed-flaky' ? 'outcome-fail' : 'outcome-pass'}`}>
                          {spec.label}
                        </span>
                      </td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{spec.sampleTest.name}</div>
                        <div style={{ color: 'var(--ink-secondary)', marginTop: '2px' }}>
                          <code>{spec.sampleTest.file}</code>
                        </div>
                      </td>
                      <td>
                        <code>{spec.sampleTest.settingsKey}</code>
                      </td>
                      <td>
                        <code>{spec.sampleTest.fingerprint}</code>
                      </td>
                      <td className="tabular">
                        {spec.sampleTest.evidence.map((e) => `${e.outcome} (#${e.runAttempt})`).join(' · ')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <section id="quickstart" className="section section-alt">
          <div className="container">
            <div className="section-header">
              <div className="section-folio">
                <span className="section-num">03</span>
                <span className="section-kicker">Quickstart</span>
              </div>
              <div>
                <h2 className="section-title">Add to GitHub Actions</h2>
                <p className="section-desc">
                  Run <code>raunaksahahere/flakeprint@v0</code> after any test step that writes JUnit XML. Re-run failed jobs to surface tests that flip between attempts.
                </p>
              </div>
            </div>

            <QuickstartBuilder />

            <div className="table-wrap">
              <table className="swiss-table">
                <thead>
                  <tr>
                    <th>Input</th>
                    <th>Default</th>
                    <th>Purpose</th>
                  </tr>
                </thead>
                <tbody>
                  {ACTION_INPUTS.map((input) => (
                    <tr key={input.name}>
                      <td>
                        <code>{input.name}</code>
                      </td>
                      <td>
                        <code>{input.defaultVal}</code>
                      </td>
                      <td>{input.purpose}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <section id="architecture" className="section">
          <div className="container">
            <div className="section-header">
              <div className="section-folio">
                <span className="section-num">04</span>
                <span className="section-kicker">Architecture</span>
              </div>
              <div>
                <h2 className="section-title">Shards, redaction, and packages</h2>
                <p className="section-desc">
                  Each job attempt writes its own shard file so parallel matrix jobs never conflict when pushing history.
                </p>
              </div>
            </div>

            <div className="arch-grid">
              <div className="arch-cell">
                <h3 className="arch-title">Shard layout</h3>
                <p className="arch-body">
                  History is stored at <code>runs/YYYY/MM/&lt;sha&gt;/&lt;run_id&gt;-&lt;attempt&gt;-&lt;jobKey&gt;.ndjson.gz</code> on the <code>flakeprint-data</code> branch.
                </p>
              </div>
              <div className="arch-cell">
                <h3 className="arch-title">Token &amp; secret safety</h3>
                <p className="arch-body">
                  Tokens pass to git via environment HTTP headers, never in URLs or <code>.git/config</code>. Error text is redacted and truncated before storage.
                </p>
              </div>
              <div className="arch-cell">
                <h3 className="arch-title">Monorepo layout</h3>
                <p className="arch-body">
                  <code>packages/core</code> handles JUnit parsing, fingerprints, and classification; <code>packages/action</code> bundles the Action; <code>apps/web</code> serves the dashboard.
                </p>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="footer">
        <div className="container footer-inner">
          <span>Flakeprint · Apache License 2.0</span>
          <a
            href="https://github.com/raunaksahahere/flakeprint"
            target="_blank"
            rel="noreferrer"
          >
            github.com/raunaksahahere/flakeprint
          </a>
        </div>
      </footer>
    </div>
  );
}
export default App;
