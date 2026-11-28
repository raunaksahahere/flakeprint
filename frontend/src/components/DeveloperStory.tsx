import { useEffect, useRef, useState } from 'react';

interface PathStep {
  id: string;
  num: string;
  label: string;
  title: string;
  side: 'left' | 'right';
}

const PATH_STEPS: PathStep[] = [
  { id: 'dev', num: '01', label: 'Developer', title: 'Code pushed to PR', side: 'left' },
  { id: 'shard', num: '02', label: 'CI Shard', title: 'Redacted shard saved', side: 'right' },
  { id: 'flip', num: '03', label: 'Flip Check', title: 'FAIL -> PASS caught', side: 'left' },
  { id: 'quarantine', num: '04', label: 'Quarantine', title: 'Guard & owner routed', side: 'right' },
  { id: 'merge', num: '05', label: 'Destination', title: 'Stress-verified merge', side: 'left' },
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

function StepAnimation({ id }: { id: string }) {
  if (id === 'dev') {
    return (
      <div className="anim-stage">
        <div className="anim-node">PR</div>
        <div className="anim-wire">
          <span className="anim-packet" />
        </div>
        <div className="anim-node lime">CI</div>
      </div>
    );
  }
  if (id === 'shard') {
    return (
      <div className="anim-stage col">
        <div className="anim-redact-row">
          <span className="anim-secret">TOKEN_XYZ</span>
          <span className="anim-arrow">→</span>
          <span className="anim-clean">[REDACTED].ndjson.gz</span>
        </div>
        <div className="anim-bar-track">
          <span className="anim-bar-sweep" />
        </div>
      </div>
    );
  }
  if (id === 'flip') {
    return (
      <div className="anim-stage">
        <span className="anim-pill crimson">#1 FAIL</span>
        <span className="anim-flip-arrows">⇄</span>
        <span className="anim-pill lime">#2 PASS</span>
      </div>
    );
  }
  if (id === 'quarantine') {
    return (
      <div className="anim-stage">
        <span className="anim-shield-pulse">SHIELD</span>
        <span className="anim-arrow">→</span>
        <span className="anim-pill dark">@raunaksahahere</span>
      </div>
    );
  }
  return (
    <div className="anim-stage col">
      <div className="anim-streak">
        {[1, 2, 3, 4, 5].map((n) => (
          <span key={n} className="anim-streak-dot" style={{ animationDelay: `${n * 110}ms` }}>
            ✓
          </span>
        ))}
      </div>
      <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--lime)' }}>
        10/10 stress pass · Ready to merge
      </div>
    </div>
  );
}

const ROAD_PATH =
  'M 220 70 C 220 180, 680 150, 680 265 C 680 380, 220 350, 220 470 C 220 590, 680 560, 680 675 C 680 790, 220 760, 220 880';
const ROAD_LEN = 2100;

export function DeveloperStory({ onSkip }: { onSkip: () => void }) {
  const containerRef = useRef<HTMLElement | null>(null);
  const nodeRefs = useRef<Array<HTMLDivElement | null>>([]);
  const [scrollStep, setScrollStep] = useState<number>(0);
  const [hoveredStep, setHoveredStep] = useState<number | null>(null);
  const [progress, setProgress] = useState<number>(0);

  useEffect(() => {
    function handleScroll() {
      const container = containerRef.current;
      if (!container) return;

      const rect = container.getBoundingClientRect();
      const vh = window.innerHeight;
      const total = Math.max(1, rect.height - vh * 0.35);
      const passed = Math.min(total, Math.max(0, vh * 0.55 - rect.top));
      setProgress(passed / total);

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

  const dashOffset = Math.max(0, ROAD_LEN * (1 - progress));

  return (
    <section ref={containerRef} className="path-story-section" aria-label="Developer hillside path story">
      <div className="story-header">
        <div>
          <span className="landing-card-tag">Developer Switchback · Hover Logo or Scroll</span>
          <h2 className="story-title">How Flakeprint works along the pipeline</h2>
        </div>
        <button type="button" className="skip-story-btn" onClick={onSkip}>
          <span>Skip Story</span>
          <span>↓</span>
        </button>
      </div>

      <div className="hill-road-wrap">
        <svg
          className="hill-road-svg"
          viewBox="0 0 900 950"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="hillRoadGrad" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#161A1D" />
              <stop offset="55%" stopColor="#CCFF00" />
              <stop offset="100%" stopColor="#D6335C" />
            </linearGradient>
          </defs>
          {/* Outer hillside road shoulder */}
          <path
            d={ROAD_PATH}
            fill="none"
            stroke="#E4E3DD"
            strokeWidth="28"
            strokeLinecap="round"
          />
          {/* Animated lit road */}
          <path
            d={ROAD_PATH}
            fill="none"
            stroke="url(#hillRoadGrad)"
            strokeWidth="20"
            strokeLinecap="round"
            strokeDasharray={ROAD_LEN}
            strokeDashoffset={dashOffset}
          />
          {/* Center dashed highway markings */}
          <path
            d={ROAD_PATH}
            fill="none"
            stroke="#FFFFFF"
            strokeWidth="3"
            strokeDasharray="12 14"
            strokeLinecap="round"
            opacity="0.7"
          />
        </svg>

        <div className="hill-nodes">
          {PATH_STEPS.map((step, idx) => {
            const isHovered = hoveredStep === idx;
            const isInView = scrollStep === idx;
            const isPassed = scrollStep > idx || (scrollStep === -1 && progress >= 0.92);
            const showAnim = isHovered || (hoveredStep === null && isInView);

            return (
              <div
                key={step.id}
                ref={(el) => {
                  nodeRefs.current[idx] = el;
                }}
                className={`hill-row ${step.side}`}
                onMouseEnter={() => setHoveredStep(idx)}
                onMouseLeave={() => setHoveredStep(null)}
              >
                <button
                  type="button"
                  className={`path-logo-btn${showAnim ? ' lit' : ''}${isPassed ? ' done' : ''}`}
                  onFocus={() => setHoveredStep(idx)}
                  onBlur={() => setHoveredStep(null)}
                  aria-label={`${step.num} ${step.label}: ${step.title}`}
                >
                  <StepLogo id={step.id} />
                  <span className="path-logo-caption">{step.label}</span>
                </button>

                <div className={`hill-anim-box${showAnim ? ' visible' : ' vanished'}`}>
                  <div className="hill-anim-head">
                    <span className="story-step-num tabular">{step.num}</span>
                    <span className="hill-anim-title">{step.title}</span>
                  </div>
                  <StepAnimation id={step.id} />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
