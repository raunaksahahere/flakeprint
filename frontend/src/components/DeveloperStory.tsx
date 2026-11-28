import { useEffect, useRef, useState } from 'react';

interface PathStep {
  id: string;
  num: string;
  label: string;
  tag: string;
  title: string;
  story: string;
  cmd: string;
}

const PATH_STEPS: PathStep[] = [
  {
    id: 'dev',
    num: '01',
    label: 'Developer',
    tag: 'Push PR',
    title: 'Developer pushes code to GitHub',
    story: 'A developer opens a pull request. Flakeprint hooks in right after the test step with 5 lines of YAML.',
    cmd: 'git push origin feat/checkout-fix',
  },
  {
    id: 'shard',
    num: '02',
    label: 'CI Shard',
    tag: 'M1–M2 · Record',
    title: 'Redacted shard saved to flakeprint-data',
    story: 'JUnit/CTRF/Go/TRX results are parsed, secrets redacted, and a compressed shard is written for this exact settingsKey.',
    cmd: 'runs/2026/11/a84f91c/14029184-1.ndjson.gz',
  },
  {
    id: 'flip',
    num: '03',
    label: 'Flip Check',
    tag: 'M6–M8 · Analyze',
    title: 'Re-run catches the same-commit flip',
    story: 'Attempt #1 failed and attempt #2 passed on the same commit. Flakeprint marks it Confirmed Flaky and updates one sticky PR comment.',
    cmd: 'CONFIRMED FLAKY (FAIL -> PASS) · Beta score 18%',
  },
  {
    id: 'quarantine',
    num: '04',
    label: 'Quarantine',
    tag: 'M10–M12 · Guard',
    title: 'Quarantine policy & CODEOWNERS routing',
    story: 'Enforces .flakeprint/quarantine.yml with expiry and fingerprint guards, assigns the owner, and never hides the original failure.',
    cmd: 'Assigned @raunaksahahere · fp_9a4c2e1b guarded',
  },
  {
    id: 'merge',
    num: '05',
    label: 'Destination',
    tag: 'M13–M15 · Verified',
    title: 'Stress-verified & ready to merge',
    story: 'Developer runs flakeprint stress across Docker matrix images, hits 5/5 recovery passes, and merges with an Evidence Capsule.',
    cmd: 'npx flakeprint stress --runs 10 -> 10/10 PASS',
  },
];

function StepLogo({ id }: { id: string }) {
  switch (id) {
    case 'dev':
      return (
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12" cy="8" r="3.5" stroke="currentColor" strokeWidth="1.8" />
          <path d="M5 19.5C5.8 16.2 8.6 14.5 12 14.5C15.4 14.5 18.2 16.2 19 19.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );
    case 'shard':
      return (
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M7 4H14L18 8V20H7V4Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
          <path d="M14 4V8H18M10 13H15M10 16.5H13.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );
    case 'flip':
      return (
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M4 9C5.5 5.8 8.6 4 12 4C15.8 4 18.9 6.2 20 9.5M20 9.5V5.5M20 9.5H16" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M20 15C18.5 18.2 15.4 20 12 20C8.2 20 5.1 17.8 4 14.5M4 14.5V18.5M4 14.5H8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'quarantine':
      return (
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M12 3L19 6V11.5C19 15.8 16 19.3 12 21C8 19.3 5 15.8 5 11.5V6L12 3Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
          <path d="M9.5 12L11.2 13.7L15 9.8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    default:
      return (
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth="1.8" />
          <path d="M8.5 12.5L11 15L16 9.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
  }
}

export function DeveloperStory({ onSkip }: { onSkip: () => void }) {
  const containerRef = useRef<HTMLElement | null>(null);
  const nodeRefs = useRef<Array<HTMLDivElement | null>>([]);
  const [scrollStep, setScrollStep] = useState<number>(0);
  const [hoveredStep, setHoveredStep] = useState<number | null>(null);
  const [progressPct, setProgressPct] = useState<number>(0);

  useEffect(() => {
    function handleScroll() {
      const container = containerRef.current;
      if (!container) return;

      const rect = container.getBoundingClientRect();
      const vh = window.innerHeight;
      const total = Math.max(1, rect.height - vh * 0.4);
      const passed = Math.min(total, Math.max(0, vh * 0.55 - rect.top));
      setProgressPct(Math.round((passed / total) * 100));

      // Find the node closest to the viewport reading band; vanish cards once scrolled past
      let closestIdx = -1;
      let closestDist = Infinity;
      nodeRefs.current.forEach((el, idx) => {
        if (!el) return;
        const r = el.getBoundingClientRect();
        const center = r.top + r.height / 2;
        if (center >= vh * 0.14 && center <= vh * 0.82) {
          const dist = Math.abs(center - vh * 0.45);
          if (dist < closestDist) {
            closestDist = dist;
            closestIdx = idx;
          }
        }
      });
      setScrollStep(closestIdx);
    }

    handleScroll();
    window.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('resize', handleScroll);
    return () => {
      window.removeEventListener('scroll', handleScroll);
      window.removeEventListener('resize', handleScroll);
    };
  }, []);

  return (
    <section ref={containerRef} className="path-story-section" aria-label="Developer path story">
      <div className="story-header">
        <div>
          <span className="landing-card-tag">Developer Path · Hover Logo or Scroll</span>
          <h2 className="story-title">How Flakeprint works along your pipeline</h2>
        </div>
        <button type="button" className="skip-story-btn" onClick={onSkip}>
          <span>Skip Story</span>
          <span>↓</span>
        </button>
      </div>

      <div className="path-timeline">
        <div className="path-track" aria-hidden="true">
          <div className="path-fill" style={{ height: `${progressPct}%` }} />
        </div>

        {PATH_STEPS.map((step, idx) => {
          const isHovered = hoveredStep === idx;
          const isInView = scrollStep === idx;
          const isPassed = scrollStep > idx || (scrollStep === -1 && progressPct >= 95);
          const showCard = isHovered || (hoveredStep === null && isInView);

          return (
            <div
              key={step.id}
              ref={(el) => {
                nodeRefs.current[idx] = el;
              }}
              className={`path-node-row${isPassed ? ' passed' : ''}${showCard ? ' active' : ''}`}
              onMouseEnter={() => setHoveredStep(idx)}
              onMouseLeave={() => setHoveredStep(null)}
            >
              <button
                type="button"
                className={`path-logo-btn${showCard ? ' lit' : ''}${isPassed ? ' done' : ''}`}
                onFocus={() => setHoveredStep(idx)}
                onBlur={() => setHoveredStep(null)}
                aria-label={`${step.num} ${step.label}: ${step.title}`}
              >
                <StepLogo id={step.id} />
                <span className="path-logo-caption">{step.label}</span>
              </button>

              <div className={`path-story-card${showCard ? ' visible' : ' vanished'}`}>
                <div className="path-card-head">
                  <span className="story-step-num tabular">{step.num}</span>
                  <span className="story-step-tag">{step.tag}</span>
                </div>
                <h3 className="path-card-title">{step.title}</h3>
                <p className="path-card-body">{step.story}</p>
                <code className="path-card-cmd">{step.cmd}</code>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
