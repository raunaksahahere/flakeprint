import { useEffect, useRef, useState } from 'react';

interface SceneRange {
  id: number;
  title: string;
  start: number;
  end: number;
}

const SCENES: SceneRange[] = [
  { id: 1, title: 'The Developer', start: 0, end: 10 },
  { id: 2, title: 'The First Failure', start: 10, end: 20 },
  { id: 3, title: 'The Retry', start: 20, end: 30 },
  { id: 4, title: 'The Real Cost', start: 30, end: 40 },
  { id: 5, title: 'Introducing Flakeprint', start: 40, end: 48 },
  { id: 6, title: 'How Flakeprint Works', start: 48, end: 60 },
  { id: 7, title: 'The Flakeprint Interface', start: 60, end: 72 },
  { id: 8, title: 'Detection & Reliability', start: 72, end: 78 },
  { id: 9, title: 'More Than Detection', start: 78, end: 85 },
  { id: 10, title: 'Developer Toolchain', start: 85, end: 90 },
  { id: 11, title: 'Dashboard & Backend', start: 90, end: 94 },
  { id: 12, title: 'The Business Impact', start: 94, end: 97 },
  { id: 13, title: 'Final Brand Moment', start: 97, end: 100 },
];

export function CinematicStory({
  onOpenHome,
  onSkip,
}: {
  onOpenHome: () => void;
  onSkip: () => void;
}) {
  const runwayRef = useRef<HTMLDivElement | null>(null);
  const [pct, setPct] = useState(0);

  useEffect(() => {
    let raf = 0;
    const update = () => {
      const el = runwayRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const scrollable = Math.max(1, el.offsetHeight - window.innerHeight);
      const scrolled = Math.min(scrollable, Math.max(0, -rect.top));
      setPct((scrolled / scrollable) * 100);
    };

    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(update);
    };

    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, []);

  const currentScene =
    SCENES.find((s) => pct >= s.start && pct < s.end) ??
    (pct >= 97 ? SCENES[12] : SCENES[0]);

  const localProgress = (start: number, end: number) =>
    Math.min(1, Math.max(0, (pct - start) / Math.max(0.001, end - start)));

  const sceneClass = (id: number) =>
    `cinema-scene${currentScene.id === id ? ' active' : ''}`;

  // Sub-progress helpers for camera & zoom animations
  const p1 = localProgress(0, 10);
  const p2 = localProgress(10, 20);
  const p3 = localProgress(20, 30);
  const p6 = localProgress(48, 60);
  const p7 = localProgress(60, 72);

  return (
    <div ref={runwayRef} className="cinema-runway">
      <div className="cinema-stage">
        {/* Top Light-Theme HUD */}
        <div className="cinema-hud">
          <div className="cinema-hud-left">
            <span className="cinema-scene-pill tabular">
              SCENE {String(currentScene.id).padStart(2, '0')} / 13
            </span>
            <span className="cinema-scene-name">{currentScene.title}</span>
          </div>

          <div className="cinema-progress-track" aria-hidden="true">
            <div className="cinema-progress-fill" style={{ width: `${pct}%` }} />
          </div>

          <div className="cinema-hud-actions">
            <button type="button" className="cinema-btn-ghost" onClick={onSkip}>
              Skip Story ↓
            </button>
            <button type="button" className="cinema-btn-dark" onClick={onOpenHome}>
              Open Projects
            </button>
          </div>
        </div>

        {/* SCENE 01 — THE DEVELOPER (0–10%) */}
        <section className={sceneClass(1)} aria-label="Scene 01 The Developer">
          <div
            className="cinema-split"
            style={{ transform: `scale(${1 + p1 * 0.06})` }}
          >
            <div className="cinema-copy">
              <span className="cinema-kicker">SCENE 01 · WORKSPACE</span>
              <h2 className="cinema-h2">Every release starts with a change.</h2>
              <p
                className="cinema-sub"
                style={{ opacity: p1 > 0.35 ? 1 : 0.35 }}
              >
                And every change needs to be tested.
              </p>
            </div>
            <div className="cinema-laptop-frame">
              <div className="cinema-laptop-bar">
                <span className="dot-r" />
                <span className="dot-y" />
                <span className="dot-g" />
                <span>checkout-service · payment.ts</span>
              </div>
              <pre className="cinema-code">
                <code>{`export async function authorizePayment(orderId: string) {\n  const token = await gateway.refreshToken(orderId);\n  return gateway.charge({ orderId, token });\n}\n\n$ git commit -am "feat: refresh payment token"`}</code>
              </pre>
            </div>
          </div>
        </section>

        {/* SCENE 02 — THE FIRST FAILURE (10–20%) */}
        <section className={sceneClass(2)} aria-label="Scene 02 The First Failure">
          <div className="cinema-split">
            <div className="cinema-copy">
              <span className="cinema-kicker crimson">SCENE 02 · BUILD #142</span>
              <h2 className="cinema-h2">One failed test.</h2>
              <p
                className="cinema-sub"
                style={{ opacity: p2 > 0.35 ? 1 : 0.35 }}
              >
                Is it a real bug?
              </p>
              <div className="cinema-status-banner fail">
                TESTS FAILED · 1 failed · 487 passed
              </div>
            </div>
            <div className="cinema-terminal-card">
              <div className="cinema-term-head">BUILD #142 · Running tests...</div>
              <div className="cinema-log-line pass">[PASS] user authentication</div>
              <div className="cinema-log-line pass">[PASS] checkout calculation</div>
              <div className="cinema-log-line pass">[PASS] payment validation</div>
              <div className="cinema-log-line fail">[FAIL] payment_timeout_test</div>
              <div className="cinema-log-line pass">[PASS] order creation</div>
              <div className="cinema-error-box">
                TimeoutError: request exceeded expected response time
              </div>
            </div>
          </div>
        </section>

        {/* SCENE 03 — THE RETRY (20–30%) */}
        <section className={sceneClass(3)} aria-label="Scene 03 The Retry">
          <div className="cinema-center-stage">
            <div className="cinema-pill-row">
              <span className="cinema-meta-pill">SAME COMMIT · a84f91c</span>
              <span className="cinema-meta-pill">SAME CODE</span>
              <span className="cinema-meta-pill crimson">DIFFERENT RESULT</span>
            </div>
            <h2 className="cinema-h2">
              The code didn&apos;t change.{' '}
              <span style={{ opacity: p3 > 0.3 ? 1 : 0.3 }}>The result did.</span>
            </h2>
            <p className="cinema-sub" style={{ opacity: p3 > 0.55 ? 1 : 0.25 }}>
              This is a flaky test.
            </p>
            <div className="cinema-compare-grid">
              <div className="cinema-compare-card fail">
                <div className="compare-label">BUILD #142 · ATTEMPT 1</div>
                <code>[FAIL] payment_timeout_test</code>
                <span className="compare-sha">commit a84f91c</span>
              </div>
              <div className="cinema-rerun-btn">Re-run failed jobs →</div>
              <div className="cinema-compare-card pass">
                <div className="compare-label">BUILD #143 · PASSED</div>
                <code>[PASS] payment_timeout_test</code>
                <span className="compare-sha">commit a84f91c</span>
              </div>
            </div>
          </div>
        </section>

        {/* SCENE 04 — THE REAL COST (30–40%) */}
        <section className={sceneClass(4)} aria-label="Scene 04 The Real Cost">
          <div className="cinema-center-stage">
            <span className="cinema-kicker crimson">SCENE 04 · THE REAL COST</span>
            <h2 className="cinema-h2">
              False alarms cost time. Repeated retries cost money. Unreliable tests reduce confidence.
            </h2>
            <div className="cinema-cost-grid">
              <div className="cinema-cost-card">
                <div className="cost-badge">REPEATED RETRIES</div>
                <p>Developers re-running red pipelines without changing a line of code.</p>
              </div>
              <div className="cinema-cost-card">
                <div className="cost-badge">LOST ENGINEERING TIME</div>
                <p>Switching between terminals and logs to investigate meaningless failures.</p>
              </div>
              <div className="cinema-cost-card">
                <div className="cost-badge">DELAYED RELEASES</div>
                <p>Build queues growing while pull requests wait on flaky checks.</p>
              </div>
              <div className="cinema-cost-card">
                <div className="cost-badge">UNRELIABLE CI SIGNALS</div>
                <p>Red pipelines appearing and disappearing until teams ignore alerts.</p>
              </div>
            </div>
          </div>
        </section>

        {/* SCENE 05 — INTRODUCING FLAKEPRINT (40–48%) */}
        <section className={sceneClass(5)} aria-label="Scene 05 Introducing Flakeprint">
          <div className="cinema-center-stage">
            <div className="cinema-wordmark">FLAKEPRINT</div>
            <h2 className="cinema-h2">Meet Flakeprint.</h2>
            <p className="cinema-sub">
              Understand your test failures. Identify flaky behaviour. Keep the evidence.
            </p>
            <div className="cinema-flow-strip">
              <span className="flow-node">GitHub Actions</span>
              <span className="flow-arrow">→</span>
              <span className="flow-node lime">Flakeprint Analysis</span>
              <span className="flow-arrow">→</span>
              <span className="flow-node">Evidence on flakeprint-data</span>
            </div>
          </div>
        </section>

        {/* SCENE 06 — HOW FLAKEPRINT WORKS (48–60%) */}
        <section className={sceneClass(6)} aria-label="Scene 06 How Flakeprint Works">
          <div className="cinema-center-stage">
            <span className="cinema-kicker">SCENE 06 · PIPELINE</span>
            <h2 className="cinema-h2">How Flakeprint works</h2>
            <div className="cinema-steps-5">
              {[
                ['01', 'TEST', 'GitHub Actions runs the project tests'],
                ['02', 'COLLECT', 'Reads JUnit & native test reports'],
                ['03', 'COMPARE', 'Same test, same commit, same settings'],
                ['04', 'ANALYZE', 'Classifies health via historical evidence'],
                ['05', 'REPORT', 'Run links, fingerprints & context'],
              ].map(([num, label, desc], idx) => {
                const active = p6 * 5 >= idx;
                return (
                  <div key={num} className={`cinema-step-box${active ? ' lit' : ''}`}>
                    <span className="step-num tabular">{num}</span>
                    <strong>{label}</strong>
                    <span>{desc}</span>
                  </div>
                );
              })}
            </div>
            <div className="cinema-flow-chain">
              GITHUB ACTIONS → TEST REPORTS → FLAKEPRINT ANALYSIS → HISTORICAL EVIDENCE → ACTIONABLE FINDINGS
            </div>
          </div>
        </section>

        {/* SCENE 07 — THE FLAKEPRINT INTERFACE (60–72%) */}
        <section className={sceneClass(7)} aria-label="Scene 07 The Flakeprint Interface">
          <div className="cinema-dash-wrap">
            <div className="cinema-dash-head">
              <div>
                <strong>FLAKEPRINT</strong> · Repository: <code>checkout-service</code>
              </div>
              <div className="cinema-dash-counts tabular">
                <span>Tests analyzed: 486</span>
                <span className="lime-tag">Confirmed flaky: 8</span>
                <span>Suspected: 12</span>
                <span>New: 3</span>
                <span className="rose-tag">Broken: 5</span>
              </div>
            </div>
            <div className="cinema-dash-body">
              <table className="cinema-table">
                <thead>
                  <tr>
                    <th>TEST</th>
                    <th>STATUS</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td><code>checkout_total</code></td>
                    <td>Healthy</td>
                  </tr>
                  <tr className="highlight-row">
                    <td><code>payment_timeout</code></td>
                    <td><strong>Confirmed flaky</strong></td>
                  </tr>
                  <tr>
                    <td><code>payment_validation</code></td>
                    <td>Broken</td>
                  </tr>
                  <tr>
                    <td><code>user_authentication</code></td>
                    <td>Healthy</td>
                  </tr>
                  <tr>
                    <td><code>inventory_sync</code></td>
                    <td>Suspected flaky</td>
                  </tr>
                </tbody>
              </table>

              <div
                className="cinema-evidence-panel"
                style={{ transform: `scale(${0.96 + p7 * 0.04})` }}
              >
                <div className="ev-panel-title">Same code. Inconsistent outcomes.</div>
                <div className="ev-runs">
                  <span className="ev-fail">RUN 142 — FAIL</span>
                  <span className="ev-pass">RUN 143 — PASS</span>
                  <span className="ev-fail">RUN 144 — FAIL</span>
                  <span className="ev-pass">RUN 145 — PASS</span>
                </div>
                <div className="ev-meta">
                  Test identity · Failure fingerprint · Commit · Workflow · Job · Run links · Previous outcomes · Settings context
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* SCENE 08 — DETECTION & RELIABILITY ANALYSIS (72–78%) */}
        <section className={sceneClass(8)} aria-label="Scene 08 Detection and Reliability Analysis">
          <div className="cinema-center-stage">
            <span className="cinema-kicker">SCENE 08 · RELIABILITY TIMELINE</span>
            <h2 className="cinema-h2">Detection and reliability analysis</h2>
            <p className="cinema-sub">
              Illustrative demo timeline tracking flake rate, confidence range, severity, and CI-cost ranking.
            </p>
            <div className="cinema-timeline-bar">
              <div className="tl-node pass">HEALTHY</div>
              <span className="flow-arrow">→</span>
              <div className="tl-node fail">BECAME FLAKY</div>
              <span className="flow-arrow">→</span>
              <div className="tl-node warn">RECOVERING</div>
              <span className="flow-arrow">→</span>
              <div className="tl-node lime">HEALTHY</div>
            </div>
          </div>
        </section>

        {/* SCENE 09 — MORE THAN DETECTION (78–85%) */}
        <section className={sceneClass(9)} aria-label="Scene 09 More Than Detection">
          <div className="cinema-center-stage">
            <span className="cinema-kicker">SCENE 09 · CAPABILITIES</span>
            <h2 className="cinema-h2">More than detection</h2>
            <div className="cinema-cost-grid">
              <div className="cinema-cost-card">
                <div className="cost-badge">QUARANTINE</div>
                <p><code>.flakeprint/quarantine.yml</code> with owner, approver, expiry date, and fingerprint-change warnings.</p>
              </div>
              <div className="cinema-cost-card">
                <div className="cost-badge">FOLLOW-UP</div>
                <p>CODEOWNERS ownership, GitHub Issues &amp; Projects, weekly digest, README badge, Slack, Teams, Discord &amp; webhooks.</p>
              </div>
              <div className="cinema-cost-card">
                <div className="cost-badge">SMART RETRY</div>
                <p><strong>Retry does not erase the original failure.</strong> Original failure stays recorded.</p>
              </div>
              <div className="cinema-cost-card">
                <div className="cost-badge">ROOT-CAUSE</div>
                <p>Timeout, network failure, race condition categories, failed vs passed comparison, and flake debt.</p>
              </div>
            </div>
          </div>
        </section>

        {/* SCENE 10 — THE DEVELOPER TOOLCHAIN (85–90%) */}
        <section className={sceneClass(10)} aria-label="Scene 10 The Developer Toolchain">
          <div className="cinema-center-stage">
            <span className="cinema-kicker">SCENE 10 · TOOLCHAIN</span>
            <h2 className="cinema-h2">Complete CLI, format, and CI compatibility</h2>
            <div className="cinema-toolchain-grid">
              <div className="cinema-cost-card">
                <div className="cost-badge">CLI</div>
                <code style={{ fontSize: '11.5px', lineHeight: 1.6 }}>
                  flakeprint record · analyze · preview · report · quarantine · retry · stress · doctor · init · config
                </code>
              </div>
              <div className="cinema-cost-card">
                <div className="cost-badge">FORMATS</div>
                <p>JUnit, CTRF, go test JSON, TRX, XUnit, TestNG, Cucumber, Robot, Mocha</p>
              </div>
              <div className="cinema-cost-card">
                <div className="cost-badge">CI &amp; OS</div>
                <p>GitHub Actions, GitLab CI, Jenkins, CircleCI, Buildkite, Azure, Bitbucket · Linux, Windows, macOS stress testing</p>
              </div>
            </div>
          </div>
        </section>

        {/* SCENE 11 — DASHBOARD & BACKEND (90–94%) */}
        <section className={sceneClass(11)} aria-label="Scene 11 Dashboard and Backend">
          <div className="cinema-center-stage">
            <span className="cinema-kicker">SCENE 11 · ARCHITECTURE</span>
            <h2 className="cinema-h2">Dashboard and backend API</h2>
            <p className="cinema-sub">
              Overview · Test list · Per-test page · Comparison · Analytics · Setup wizard · CSV/JSON export · GitHub App sign-in
            </p>
            <div className="cinema-flow-chain">
              API → Test analysis → History mirroring → Webhooks → Org analytics → Gemini-powered optional explanations
            </div>
            <div className="cinema-meta-pill" style={{ marginTop: '12px' }}>
              AI-assisted explanations are optional.
            </div>
          </div>
        </section>

        {/* SCENE 12 — THE BUSINESS IMPACT (94–97%) */}
        <section className={sceneClass(12)} aria-label="Scene 12 The Business Impact">
          <div className="cinema-center-stage">
            <span className="cinema-kicker">SCENE 12 · ENGINEERING IMPACT</span>
            <h2 className="cinema-h2">Organized CI. Confident releases.</h2>
            <div className="cinema-cost-grid">
              <div className="cinema-cost-card">
                <div className="cost-badge">LESS TIME INVESTIGATING FALSE FAILURES</div>
              </div>
              <div className="cinema-cost-card">
                <div className="cost-badge">LESS REPETITIVE RETRYING</div>
              </div>
              <div className="cinema-cost-card">
                <div className="cost-badge">BETTER CI VISIBILITY</div>
              </div>
              <div className="cinema-cost-card">
                <div className="cost-badge">MORE CONFIDENT RELEASES</div>
              </div>
            </div>
          </div>
        </section>

        {/* SCENE 13 — FINAL BRAND MOMENT (97–100%) */}
        <section className={sceneClass(13)} aria-label="Scene 13 Final Brand Moment">
          <div className="cinema-center-stage">
            <div className="cinema-wordmark">FLAKEPRINT</div>
            <h2 className="cinema-h2">
              Understand failures. Detect flakiness. Build with confidence.
            </h2>
            <p className="cinema-sub">
              A test failure should be understood, not just rerun.
            </p>
            <div style={{ display: 'flex', gap: '12px', marginTop: '12px' }}>
              <button type="button" className="cinema-btn-dark" onClick={onOpenHome}>
                Open Projects Home →
              </button>
              <button type="button" className="cinema-btn-ghost" onClick={onSkip}>
                View Capabilities
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
