'use client';

import { useState } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowUpRight,
  ArrowRight,
  GitFork,
  Fingerprint,
  Activity,
  Terminal,
  GitBranch,
  ShieldCheck,
  Play,
  ScanLine,
  CheckCircle2,
  XCircle,
  Menu,
  X,
} from 'lucide-react';
import DeveloperDecor from './DeveloperDecor';
import DissolveLogo from './DissolveLogo';

interface LandingPageProps {
  /** GitHub sign-in (the dashboard's GitHub App OAuth). Undefined when the app is not configured. */
  signInHref: string | undefined;
  /** Login of the signed-in user, if any: the buttons then open the dashboard instead. */
  signedInAs: string | undefined;
  error: string | undefined;
  configError: string | undefined;
}

const features = [
  {
    icon: Fingerprint,
    title: 'Fingerprint failures',
    desc: 'Identify recurring failure signatures across test executions.',
  },
  {
    icon: Activity,
    title: 'Detect instability',
    desc: 'Separate flaky behaviour from genuine software failures.',
  },
  {
    icon: GitBranch,
    title: 'Trace every execution',
    desc: 'Investigate failures across commits, environments and workflows.',
  },
  {
    icon: ShieldCheck,
    title: 'Restore confidence',
    desc: 'Make your CI pipeline predictable and reliable again.',
  },
];

export function LandingPage({ signInHref, signedInAs, error, configError }: LandingPageProps) {
  const [run, setRun] = useState(0);
  const [menu, setMenu] = useState(false);
  const outcomes = ['PASS', 'FAIL', 'PASS'];
  const status = outcomes[run % 3];
  const dashboardHref = signedInAs ? '/repos' : signInHref;

  return (
    <div className="site">
      <nav className="navbar">
        <a className="brand" href="#">
          <img
            src="/logo.jpeg"
            alt="Flakeprint"
            onError={(e) => {
              e.currentTarget.style.display = 'none';
            }}
          />
          flakeprint<span>.</span>
        </a>

        <div className={`navlinks ${menu ? 'open' : ''}`}>
          <a href="#product" onClick={() => setMenu(false)}>
            Product
          </a>
          <a href="#engine" onClick={() => setMenu(false)}>
            How it works
          </a>
          <a href="#simulation" onClick={() => setMenu(false)}>
            Playground
          </a>
          <a href="/inputs" onClick={() => setMenu(false)}>
            Action Inputs
          </a>
        </div>

        {dashboardHref ? (
          <a className="nav-button" href={dashboardHref}>
            {signedInAs ? `Open Dashboard · @${signedInAs}` : 'Sign in with GitHub'} <ArrowUpRight size={16} />
          </a>
        ) : (
          <a className="nav-button" href="#simulation">
            Explore <ArrowUpRight size={16} />
          </a>
        )}

        <button
          type="button"
          className="mobile-menu"
          aria-label="Toggle navigation"
          onClick={() => setMenu(!menu)}
        >
          {menu ? <X /> : <Menu />}
        </button>
      </nav>

      {error || configError ? (
        <div role="alert" className="landing-alert">
          {error ? <span>{error}</span> : null}
          {configError ? (
            <span>
              <b>Not configured.</b> {configError}
            </span>
          ) : null}
        </div>
      ) : null}

      <main>
        <section className="hero" id="product">
          <DeveloperDecor />
          <DissolveLogo />

          <motion.div
            className="hero-copy"
            initial={{ opacity: 0, y: 40 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.8 }}
          >
            <div className="eyebrow">
              <span className="pulse-dot" />
              A BETTER WAY TO DEBUG CI
            </div>

            <h1>
              Good code.
              <br />
              Bad <span>tests.</span>
            </h1>

            <h2>Know which failures matter.</h2>

            <p>
              Find unreliable tests before they slow your team down.
              Understand what failed, and why.
            </p>

            <div className="hero-actions">
              <a href={dashboardHref ?? '/repos'} className="primary">
                Explore Flakeprint <ArrowUpRight size={19} />
              </a>

              <a href="#engine" className="secondary">
                <Terminal size={18} /> How it works
              </a>
            </div>

            <div className="technical">
              <GitBranch size={15} />
              LESS NOISE.
              <span>BETTER SOFTWARE.</span>
            </div>
          </motion.div>

          <motion.div
            className="visual"
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 1 }}
          >
            <div className="visual-label">
              <ScanLine size={15} /> FP_ENGINE / 001
            </div>

            <div className="orbit orbit-one" />
            <div className="orbit orbit-two" />
            <div className="orbit orbit-three" />

            <motion.div
              className="fingerprint"
              animate={{ scale: [1, 1.045, 1] }}
              transition={{ duration: 4, repeat: Infinity }}
            >
              <Fingerprint strokeWidth={0.65} />
            </motion.div>

            <div className="scanner" />

            <div className="floating-tag tag-one">
              <CheckCircle2 size={16} /> PASS
            </div>

            <div className="floating-tag tag-two">
              <XCircle size={16} /> FLAKE DETECTED
            </div>

            <div className="visual-bottom">
              <span>SCANNING TEST SIGNATURE</span>
              <span className="lime">● ACTIVE</span>
            </div>
          </motion.div>
        </section>

        <section className="problem-section">
          <div className="section-index">02 / THE PROBLEM</div>

          <div className="problem-heading">
            <h2>
              Nothing changed.
              <br />
              Except the result.
            </h2>
            <p>
              A failed test does not always mean broken code.
              Sometimes the test itself is the problem.
            </p>
          </div>

          <div className="run-sequence">
            {['PASS', 'FAIL', 'PASS'].map((state, i) => (
              <motion.div
                key={i}
                className={`run-ticket ${state.toLowerCase()}`}
                initial={{ opacity: 0, y: 24 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: i * 0.15 }}
                whileHover={{ rotate: i === 1 ? 3 : -3 }}
              >
                <div className="ticket-top">
                  <span>EXECUTION / 0{i + 1}</span>
                  <span>a7f93c2</span>
                </div>
                <strong>{state}</strong>
                <div className="ticket-bottom">
                  <span>auth.test.ts</span>
                  {state === 'PASS' ? <CheckCircle2 size={24} /> : <XCircle size={24} />}
                </div>
              </motion.div>
            ))}
          </div>

          <div className="problem-note">
            <span>Same commit. Same test. Same environment.</span>
            <strong>That&apos;s a flake.</strong>
          </div>
        </section>

        <section className="engine" id="engine">
          <div className="eyebrow">03 / THE INVESTIGATION</div>

          <h2>
            Follow the evidence<span>.</span>
          </h2>

          <div className="feature-grid">
            {features.map((f, i) => (
              <motion.article
                className="feature"
                key={f.title}
                initial={{ opacity: 0, y: 30 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: i * 0.12 }}
                whileHover={{ y: -7 }}
              >
                <div className="feature-top">
                  <f.icon size={32} />
                  <span>0{i + 1}</span>
                </div>

                <h3>{f.title}</h3>
                <p>{f.desc}</p>
                <ArrowUpRight size={20} />
              </motion.article>
            ))}
          </div>
        </section>

        <section className="workspace-section">
          <div className="section-index">04 / THE WORKSPACE</div>

          <div className="workspace-intro">
            <h2>
              Clarity in
              <br />
              every commit.
            </h2>
            <p>
              An organized view of test executions, failure patterns
              and repository reliability.
            </p>
          </div>

          <div className="workspace-frame">
            <aside className="preview-sidebar">
              <div className="preview-brand">
                <img src="/logo.jpeg" alt="" />
                flakeprint.
              </div>
              <small>WORKSPACE PREVIEW</small>
              {['Project Overview', 'Flaky Tests', 'Broken Tests', 'Workflow Runs', 'Analytics'].map(
                (item, i) => (
                  <div key={item} className={`preview-nav ${i === 0 ? 'selected' : ''}`}>
                    <span>0{i + 1}</span>
                    {item}
                  </div>
                ),
              )}
            </aside>

            <div className="preview-content">
              <div className="preview-header">
                <div>
                  <small>REPOSITORIES / EXAMPLE</small>
                  <h3>Repository health</h3>
                </div>
                <span className="preview-status">DEMO DATA</span>
              </div>

              <div className="preview-stats">
                {[
                  ['Total executions', '1,248'],
                  ['Passed', '1,184'],
                  ['Flaky tests', '18'],
                  ['Failed runs', '64'],
                ].map(([label, value]) => (
                  <div key={label}>
                    <small>{label}</small>
                    <strong>{value}</strong>
                  </div>
                ))}
              </div>

              <div className="chart-panel">
                <div className="chart-heading">
                  <span>Execution activity</span>
                  <small>Illustrative history</small>
                </div>

                <div className="preview-chart">
                  {[36, 58, 44, 78, 55, 92, 38, 63, 81, 45, 66, 84, 54, 95, 75, 88, 42, 67, 91, 78].map(
                    (h, i) => (
                      <motion.div
                        key={i}
                        initial={{ height: 0 }}
                        whileInView={{ height: `${h}%` }}
                        viewport={{ once: true }}
                        transition={{ delay: i * 0.035, duration: 0.6 }}
                        className={i % 5 === 3 ? 'bad-bar' : 'good-bar'}
                      />
                    ),
                  )}
                </div>
              </div>

              <div className="preview-table">
                {[
                  ['auth.test.ts', 'FLAKY'],
                  ['payment.test.ts', 'HEALTHY'],
                  ['checkout.test.ts', 'BROKEN'],
                ].map(([name, state]) => (
                  <div key={name}>
                    <code>{name}</code>
                    <span className={state === 'HEALTHY' ? 'healthy-text' : 'failed-text'}>
                      {state}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        <section className="simulation" id="simulation">
          <div className="simulation-copy">
            <div className="eyebrow">05 / THE PLAYGROUND</div>

            <h2>
              Try it.
              <br />
              <span>Break it.</span>
            </h2>

            <p>
              Experience how a flaky test behaves.
              Execute the same simulated test against an unchanged commit.
            </p>

            <button type="button" className="primary" onClick={() => setRun((r) => r + 1)}>
              <Play size={17} />
              Execute test
              <ArrowRight size={18} />
            </button>

            <button type="button" className="reset" onClick={() => setRun(0)}>
              Reset simulation
            </button>
          </div>

          <div className="terminal">
            <div className="terminal-header">
              <i />
              <i />
              <i />
              <span>flakeprint / simulation</span>
            </div>

            <div className="terminal-body">
              <p>$ flakeprint stress --runs 3 -- npx vitest run auth.test.ts</p>
              <p className="muted">commit: a7f93c2</p>
              <p className="muted">environment: ubuntu-latest</p>
              <p>Execution #{run + 1}</p>

              <motion.div
                key={run}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className={`result ${status === 'PASS' ? 'pass' : 'fail'}`}
              >
                [{status}] auth.test.ts
              </motion.div>

              <div className="execution-history">
                {Array.from({ length: Math.min(run + 1, 18) }, (_, i) => (
                  <div
                    key={i}
                    className={
                      outcomes[(Math.max(0, run - 17) + i) % 3] === 'PASS'
                        ? 'history-pass'
                        : 'history-fail'
                    }
                  />
                ))}
              </div>

              <p className="muted">
                {run >= 2 ? 'Flaky behaviour detected in simulation.' : 'Execute again to compare results.'}
              </p>

              <span className="terminal-cursor">_</span>
            </div>
          </div>
        </section>

        <section className="closing-section">
          <div className="closing-copy">
            <div className="section-index">06 / BUILD BETTER</div>
            <h2>
              Stop rerunning.
              <br />
              Start understanding.
            </h2>
            {dashboardHref ? (
              <a href={dashboardHref} className="primary">
                {signedInAs ? 'Open Dashboard' : 'Sign in with GitHub'} <ArrowUpRight size={20} />
              </a>
            ) : (
              <a href="#simulation" className="primary">
                Try the playground <ArrowUpRight size={20} />
              </a>
            )}
            <p className="closing-note">
              Deterministic rules decide what is flaky; AI only explains. Flakeprint writes to a repository only when someone with
              write access clicks an action (Run stress, Re-run, Propose fix, Setup Flakeprint), and nothing is ever merged
              automatically.
            </p>
          </div>

          <div className="closing-mascot">
            <img src="/logo.jpeg" alt="Flakeprint mascot" />
          </div>
        </section>
      </main>

      <footer>
        <a className="brand" href="#">
          flakeprint<span>.</span>
        </a>
        <span>MADE FOR PEOPLE WHO BUILD.</span>
        <GitFork size={22} />
      </footer>
    </div>
  );
}
