'use client';

import { PipelineScrollytelling } from './PipelineScrollytelling';

interface LandingPageProps {
  /** GitHub sign-in (the dashboard's GitHub App OAuth). Undefined when the app is not configured. */
  signInHref: string | undefined;
  /** Login of the signed-in user, if any: the buttons then open the dashboard instead. */
  signedInAs: string | undefined;
  error: string | undefined;
  configError: string | undefined;
}

function GitHubMark() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                  <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
                </svg>
  );
}

export function LandingPage({ signInHref, signedInAs, error, configError }: LandingPageProps) {
  const dashboardHref = signedInAs ? '/repos' : signInHref;
  return (
    <div className="landing-shell">
      <header className="landing-nav">
        <div className="brand-row" style={{ marginBottom: 0, padding: 0 }}>
          <img src="/flakeprint-logo.png" alt="Flakeprint logo" style={{ width: '36px', height: '36px', borderRadius: '50%', objectFit: 'cover' }} />
          <span className="brand-name">Flakeprint</span>
        </div>

        <div className="landing-nav-links">
          {signedInAs ? (
            <a className="tab-pill active" href="/repos">
              <GitHubMark />
              <span>Open Dashboard · @{signedInAs}</span>
            </a>
          ) : signInHref ? (
            <a className="tab-pill active" href={signInHref}>
              <GitHubMark />
              <span>Sign in with GitHub</span>
            </a>
          ) : null}
        </div>
      </header>

      {error || configError ? (
        <div className="landing-container" style={{ paddingBottom: 0 }}>
          <div role="alert" className="landing-alert">
            {error ? <span>{error}</span> : null}
            {configError ? (
              <span>
                <b>Not configured.</b> {configError}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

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
              {dashboardHref ? (
                <a className="tab-pill" style={{ background: 'var(--lime)', color: '#0d0d0d', padding: '12px 22px', fontWeight: 700 }} href={dashboardHref}>
                  Explore Tested Projects →
                </a>
              ) : null}
              <a className="tab-pill" style={{ border: '1.5px solid rgba(255,255,255,0.24)', color: '#ffffff', padding: '12px 20px' }} href="/inputs">
                View Action Inputs
              </a>
            </div>
            <div className="landing-hero-note">
              <span className="landing-pulse" />
              <span>Deterministic rules decide · 10 report formats · v0.10.0</span>
            </div>
            <p className="landing-lead" style={{ fontSize: '13px', marginTop: '14px', marginBottom: 0 }}>
              Flakeprint writes to a repository only when someone with write access clicks an action (Run stress, Propose fix); fix PRs are drafts and never merged automatically. You only see repositories that both you and the app installation can access.
            </p>
          </div>

          <div className="landing-hero-art" aria-hidden="true">
            <div className="landing-orbit one" />
            <div className="landing-orbit two" />
            <img
              src="/flakeprint-logo.png"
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
              DETECTION / V0.10
            </span>
          </div>
        </section>

        <PipelineScrollytelling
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
