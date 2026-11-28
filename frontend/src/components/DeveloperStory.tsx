import { useEffect, useRef, useState } from 'react';

interface StoryStep {
  num: string;
  tag: string;
  title: string;
  summary: string;
  terminalLines: Array<{ label: string; text: string; tone?: 'lime' | 'crimson' | 'muted' }>;
}

const STORY_STEPS: StoryStep[] = [
  {
    num: '01',
    tag: 'M1–M2 · Push & Record',
    title: 'Developer pushes a PR and runs CI',
    summary:
      'Flakeprint runs after your test step, parses JUnit, CTRF, Go, or TRX output, isolates the exact settingsKey, and writes a redacted shard to flakeprint-data.',
    terminalLines: [
      { label: '$', text: 'git push origin feat/checkout-fix', tone: 'muted' },
      { label: 'RUN', text: 'ci.yml | test | ubuntu-latest | node-24', tone: 'muted' },
      { label: 'FAIL', text: 'checkout.test.ts > retries payment token refresh', tone: 'crimson' },
      { label: 'SHARD', text: 'runs/2026/11/a84f91c/14029184-1.ndjson.gz saved', tone: 'lime' },
    ],
  },
  {
    num: '02',
    tag: 'M6–M8 · Re-run & Detect',
    title: 'Re-run catches the same-commit flip',
    summary:
      'The developer clicks Re-run failed jobs. Attempt #2 passes on unchanged code — Flakeprint marks it Confirmed Flaky and updates a single sticky PR comment.',
    terminalLines: [
      { label: 'RETRY', text: 'run 14029184 attempt #2 · same commit a84f91c', tone: 'muted' },
      { label: 'PASS', text: 'checkout.test.ts passed on identical settingsKey', tone: 'lime' },
      { label: 'STATE', text: 'CONFIRMED FLAKY (FAIL -> PASS) · Beta score 18%', tone: 'crimson' },
      { label: 'PR', text: 'Sticky comment updated with attempt #1 & #2 links', tone: 'lime' },
    ],
  },
  {
    num: '03',
    tag: 'M10–M12 · Quarantine & Route',
    title: 'Quarantine with guardrails & CODEOWNERS',
    summary:
      'Flakeprint enforces .flakeprint/quarantine.yml with expiry dates and fingerprint guards, routes the issue to CODEOWNERS, and keeps original failures visible.',
    terminalLines: [
      { label: 'POLICY', text: '.flakeprint/quarantine.yml · expires 2026-12-12', tone: 'muted' },
      { label: 'GUARD', text: 'Fingerprint fp_9a4c2e1b verified (no hidden regression)', tone: 'lime' },
      { label: 'OWNER', text: 'Assigned @raunaksahahere via CODEOWNERS', tone: 'muted' },
      { label: 'RETRY', text: 'flakeprint retry kept original failure in report', tone: 'crimson' },
    ],
  },
  {
    num: '04',
    tag: 'M13–M15 · Stress & Verify',
    title: 'Developer stress-tests the fix in Docker',
    summary:
      'Before merging, the developer inspects the immutable Evidence Capsule and runs flakeprint stress across matrix images to verify recovery.',
    terminalLines: [
      { label: '$', text: 'npx flakeprint stress --runs 10 --image node:24-alpine', tone: 'muted' },
      { label: 'PASS', text: '10 / 10 stress iterations passed cleanly', tone: 'lime' },
      { label: 'STREAK', text: 'Recovery streak 5/5 -> test restored to Healthy', tone: 'lime' },
      { label: 'MERGE', text: 'Ready to merge with verified Evidence Capsule', tone: 'muted' },
    ],
  },
];

export function DeveloperStory({ onSkip }: { onSkip: () => void }) {
  const [activeStep, setActiveStep] = useState(0);
  const stepRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const idx = Number((entry.target as HTMLElement).dataset.stepIndex);
            if (!Number.isNaN(idx)) {
              setActiveStep(idx);
            }
          }
        }
      },
      { rootMargin: '-32% 0px -42% 0px', threshold: 0.2 }
    );

    for (const el of stepRefs.current) {
      if (el) observer.observe(el);
    }

    return () => observer.disconnect();
  }, []);

  const current = STORY_STEPS[activeStep] ?? STORY_STEPS[0];

  return (
    <section className="story-section" aria-label="Developer workflow story">
      <div className="story-header">
        <div>
          <span className="landing-card-tag">Developer Workflow · Scroll Story</span>
          <h2 className="story-title">How a developer uses Flakeprint</h2>
        </div>
        <button type="button" className="skip-story-btn" onClick={onSkip}>
          <span>Skip Story</span>
          <span>↓</span>
        </button>
      </div>

      <div className="story-grid">
        <div className="story-steps">
          {STORY_STEPS.map((step, idx) => {
            const isActive = idx === activeStep;
            return (
              <button
                key={step.num}
                ref={(el) => {
                  stepRefs.current[idx] = el;
                }}
                data-step-index={idx}
                type="button"
                className={`story-step-card${isActive ? ' active' : ''}`}
                onClick={() => setActiveStep(idx)}
              >
                <div className="story-step-top">
                  <span className="story-step-num tabular">{step.num}</span>
                  <span className="story-step-tag">{step.tag}</span>
                </div>
                <div className="story-step-title">{step.title}</div>
                <p className="story-step-desc">{step.summary}</p>
              </button>
            );
          })}
        </div>

        <div className="story-stage-sticky">
          <div className="story-stage" key={current.num}>
            <div className="story-stage-bar">
              <span className="story-stage-step tabular">
                STEP {current.num} / 04
              </span>
              <span className="story-stage-pill">{current.tag}</span>
            </div>

            <h3 className="story-stage-heading">{current.title}</h3>

            <div className="story-terminal">
              {current.terminalLines.map((line, i) => (
                <div
                  key={`${current.num}-${i}`}
                  className="story-term-row"
                  style={{ animationDelay: `${i * 75}ms` }}
                >
                  <span className={`story-term-badge ${line.tone ?? 'muted'}`}>
                    {line.label}
                  </span>
                  <code className="story-term-text">{line.text}</code>
                </div>
              ))}
            </div>

            <div className="story-progress-dots" aria-hidden="true">
              {STORY_STEPS.map((s, idx) => (
                <span
                  key={s.num}
                  className={`story-dot${idx === activeStep ? ' active' : ''}`}
                />
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
