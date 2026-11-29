'use client';

import { useRef, useState } from 'react';
import {
  motion,
  useMotionValueEvent,
  useScroll,
  useSpring,
  useTransform,
  type MotionValue,
} from 'framer-motion';

interface PipelineScrollytellingProps {
  onSkip?: () => void;
}

interface StepMeta {
  num: string;
  short: string;
  label: string;
  targetProgress: number;
}

const STEPS: StepMeta[] = [
  { num: '01', short: 'Run', label: 'The Developer & First Run', targetProgress: 0.08 },
  { num: '02', short: 'Fail', label: 'The Unexpected Failure', targetProgress: 0.30 },
  { num: '03', short: 'Flake', label: 'Same Code, Different Result', targetProgress: 0.50 },
  { num: '04', short: 'Track', label: 'Enter Flakeprint', targetProgress: 0.72 },
  { num: '05', short: 'ROI', label: 'Business & Developer Impact', targetProgress: 0.94 },
];

const ATTEMPT_BARS = [
  { run: '#1', topH: 38, botH: 22, topColor: '#141414', botColor: '#E11D48' },
  { run: '#2', topH: 26, botH: 48, topColor: '#E11D48', botColor: '#141414' },
  { run: '#3', topH: 52, botH: 24, topColor: '#CCFF00', botColor: '#141414' },
  { run: '#4', topH: 34, botH: 30, topColor: '#CCFF00', botColor: '#E11D48' },
  { run: '#5', topH: 44, botH: 20, topColor: '#E11D48', botColor: '#141414' },
];

function getStepIndex(p: number): number {
  if (p < 0.2) return 0;
  if (p < 0.4) return 1;
  if (p < 0.6) return 2;
  if (p < 0.82) return 3;
  return 4;
}

/** Flat geometric developer + matte-black laptop SVG driven by scroll progress (or static scene for mobile). */
function DeveloperLaptopStage({
  progress,
  staticScene,
}: {
  progress?: MotionValue<number>;
  staticScene?: 1 | 2 | 3;
}) {
  // Always call hooks unconditionally; fall back to static behavior when staticScene is supplied
  const dummy = useSpring(staticScene === 1 ? 0.14 : staticScene === 2 ? 0.3 : 0.52);
  const p = progress ?? dummy;

  // Camera zoom: zooms smoothly into the laptop screen during Scene 1, holds nicely for 2-3 without clipping developer
  const cameraScale = useTransform(p, [0, 0.14, 0.4, 0.6], [1, 1.13, 1.11, 1.09]);
  const cameraX = useTransform(p, [0, 0.14, 0.4, 0.6], [0, -12, -10, -8]);
  const cameraY = useTransform(p, [0, 0.14, 0.4, 0.6], [0, 4, 4, 2]);

  // Developer expression states
  const devHappyOpacity = useTransform(p, [0, 0.17, 0.22], [1, 1, 0]);
  const devConfusedOpacity = useTransform(p, [0.18, 0.23, 0.39, 0.44], [0, 1, 1, 0]);
  const devBaffledOpacity = useTransform(p, [0.40, 0.45, 0.6], [0, 1, 1]);

  // Cursor glide: Run Tests (Scene 1) -> Re-run Failed Jobs (Scene 3)
  const cursorOpacity = useTransform(p, [0.02, 0.05, 0.17, 0.21, 0.40, 0.43, 0.56, 0.6], [0, 1, 1, 0, 0, 1, 1, 0]);
  const cursorX = useTransform(p, [0.03, 0.1, 0.16, 0.41, 0.46, 0.55], [510, 305, 305, 345, 434, 434]);
  const cursorY = useTransform(p, [0.03, 0.1, 0.16, 0.41, 0.46, 0.55], [275, 134, 134, 220, 134, 134]);
  const cursorClickScale = useTransform(p, [0.09, 0.11, 0.13, 0.45, 0.47, 0.49], [1, 0.84, 1, 1, 0.84, 1]);

  // Click ripples
  const ripple1Scale = useTransform(p, [0.1, 0.15], [0.4, 2.2]);
  const ripple1Opacity = useTransform(p, [0.1, 0.12, 0.16], [0, 0.85, 0]);
  const ripple2Scale = useTransform(p, [0.46, 0.51], [0.4, 2.2]);
  const ripple2Opacity = useTransform(p, [0.46, 0.48, 0.52], [0, 0.85, 0]);

  // Terminal states inside laptop screen
  const run1ProgressScale = useTransform(p, [0.11, 0.19], [0.04, 0.78]);
  const run1StateOpacity = useTransform(p, [0, 0.19, 0.22], [1, 1, 0]);
  const failStateOpacity = useTransform(p, [0.19, 0.23, 0.44, 0.47], [0, 1, 1, 0]);
  const passStateOpacity = useTransform(p, [0.46, 0.50, 0.6], [0, 1, 1]);
  const run2ProgressScale = useTransform(p, [0.46, 0.51], [0.08, 1]);

  // Alert & Diagnostic floating badges
  const failAlertOpacity = useTransform(p, [0.21, 0.25, 0.39, 0.43], [0, 1, 1, 0]);
  const failAlertY = useTransform(p, [0.21, 0.25], [10, 0]);
  const zeroLinesOpacity = useTransform(p, [0.41, 0.45, 0.59], [0, 1, 1]);
  const flipPillOpacity = useTransform(p, [0.49, 0.53, 0.6], [0, 1, 1]);
  const flipPillScale = useTransform(p, [0.49, 0.53], [0.88, 1]);

  return (
    <div className="ps-laptop-screen-box">
      <motion.div
        className="ps-camera-rig"
        style={
          staticScene
            ? undefined
            : {
                scale: cameraScale,
                x: cameraX,
                y: cameraY,
              }
        }
      >
        <svg viewBox="0 0 680 430" className="ps-scene-svg" aria-hidden="true">
          {/* Subtle studio backdrop accents */}
          <circle cx="520" cy="110" r="140" fill="#F8F8F7" />
          <circle cx="155" cy="180" r="105" fill="#F8F8F7" />

          {/* Desk surface */}
          <rect x="28" y="346" width="624" height="10" rx="5" fill="#141414" />
          <rect x="74" y="356" width="12" height="54" rx="4" fill="#E4E4E7" />
          <rect x="594" y="356" width="12" height="54" rx="4" fill="#E4E4E7" />

          {/* Minimalist Coffee Mug on Desk */}
          <g transform="translate(596, 306)">
            <rect x="0" y="6" width="28" height="34" rx="6" fill="#FFFFFF" stroke="#141414" strokeWidth="2.2" />
            <path d="M28 13 H34 A5 5 0 0 1 34 25 H28" fill="none" stroke="#141414" strokeWidth="2.2" />
            <rect x="4" y="10" width="20" height="5" rx="2" fill="#141414" opacity="0.15" />
          </g>

          {/* === DEVELOPER FIGURE (Left) === */}
          <g transform="translate(46, 130)">
            {/* Chair back */}
            <rect x="8" y="96" width="76" height="114" rx="18" fill="#E4E4E7" stroke="#141414" strokeWidth="2" />

            {/* Torso */}
            <path
              d="M28 134 C28 112, 92 112, 94 134 L102 216 L20 216 Z"
              fill="#141414"
            />
            {/* Collar accent */}
            <path d="M48 118 L61 132 L74 118" fill="none" stroke="#CCFF00" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />

            {/* Head */}
            <circle cx="62" cy="76" r="31" fill="#FDE7D6" stroke="#141414" strokeWidth="2.2" />
            {/* Hair */}
            <path
              d="M31 74 C31 48, 93 46, 93 74 C86 58, 42 58, 31 74 Z"
              fill="#141414"
            />

            {/* Scene 1: Focused Developer */}
            <motion.g style={{ opacity: staticScene ? (staticScene === 1 ? 1 : 0) : devHappyOpacity }}>
              {/* Eyes looking at screen */}
              <circle cx="54" cy="76" r="2.6" fill="#141414" />
              <circle cx="72" cy="76" r="2.6" fill="#141414" />
              <path d="M56 88 Q64 93 71 88" fill="none" stroke="#141414" strokeWidth="2.2" strokeLinecap="round" />
              {/* Arm reaching to keyboard */}
              <path d="M84 146 L132 198 L162 204" fill="none" stroke="#141414" strokeWidth="14" strokeLinecap="round" strokeLinejoin="round" />
              <circle cx="164" cy="204" r="7" fill="#FDE7D6" stroke="#141414" strokeWidth="2" />
            </motion.g>

            {/* Scene 2: Confused / Frustrated Developer (hand on chin + ? bubble) */}
            <motion.g style={{ opacity: staticScene ? (staticScene === 2 ? 1 : 0) : devConfusedOpacity }}>
              {/* Furrowed brows & wavy mouth */}
              <path d="M48 68 L57 71" stroke="#141414" strokeWidth="2.2" strokeLinecap="round" />
              <path d="M77 68 L68 71" stroke="#141414" strokeWidth="2.2" strokeLinecap="round" />
              <circle cx="54" cy="77" r="2.5" fill="#141414" />
              <circle cx="72" cy="77" r="2.5" fill="#141414" />
              <path d="M55 90 Q63 85 71 90" fill="none" stroke="#141414" strokeWidth="2.2" strokeLinecap="round" />
              {/* Hand on chin */}
              <path d="M84 148 L96 122 L70 105" fill="none" stroke="#141414" strokeWidth="13" strokeLinecap="round" strokeLinejoin="round" />
              <circle cx="68" cy="103" r="7" fill="#FDE7D6" stroke="#141414" strokeWidth="2" />
              {/* ? Thought Bubble */}
              <g transform="translate(88, 6)">
                <rect x="0" y="0" width="38" height="34" rx="12" fill="#FFE4E6" stroke="#E11D48" strokeWidth="2" />
                <text x="19" y="24" textAnchor="middle" fill="#E11D48" fontSize="20" fontWeight="800">?</text>
                <circle cx="-4" cy="36" r="4" fill="#FFE4E6" stroke="#E11D48" strokeWidth="1.6" />
              </g>
            </motion.g>

            {/* Scene 3: Baffled Developer (?! bubble + shrugging hand) */}
            <motion.g style={{ opacity: staticScene ? (staticScene === 3 ? 1 : 0) : devBaffledOpacity }}>
              <circle cx="54" cy="76" r="3" fill="#141414" />
              <circle cx="72" cy="76" r="3" fill="#141414" />
              <ellipse cx="63" cy="89" rx="5" ry="3.5" fill="#141414" />
              {/* Raised questioning hand */}
              <path d="M84 148 L118 134 L126 112" fill="none" stroke="#141414" strokeWidth="13" strokeLinecap="round" strokeLinejoin="round" />
              <circle cx="127" cy="109" r="7" fill="#FDE7D6" stroke="#141414" strokeWidth="2" />
              {/* ?! Bubble */}
              <g transform="translate(88, 4)">
                <rect x="0" y="0" width="46" height="34" rx="12" fill="#141414" />
                <text x="23" y="23" textAnchor="middle" fill="#CCFF00" fontSize="16" fontWeight="800">?!</text>
              </g>
            </motion.g>
          </g>

          {/* === MATTE-BLACK LAPTOP (Center-Right) === */}
          <g>
            {/* Laptop shadow */}
            <ellipse cx="418" cy="346" rx="188" ry="8" fill="#141414" opacity="0.12" />

            {/* Laptop Lid / Frame */}
            <rect x="224" y="64" width="392" height="266" rx="16" fill="#141414" />
            <rect x="232" y="72" width="376" height="248" rx="10" fill="#1C1C1F" stroke="#2E2E34" strokeWidth="1" />
            {/* Webcam dot */}
            <circle cx="420" cy="68" r="2.2" fill="#3F3F46" />

            {/* Laptop Base */}
            <path d="M196 330 H642 L630 346 H208 Z" fill="#141414" />
            <rect x="382" y="330" width="76" height="5" rx="2.5" fill="#3F3F46" />

            {/* === LAPTOP SCREEN UI === */}
            {/* Top Bar */}
            <rect x="236" y="76" width="368" height="32" rx="8" fill="#27272A" />
            <circle cx="252" cy="92" r="4" fill="#E11D48" />
            <circle cx="265" cy="92" r="4" fill="#FACC15" />
            <circle cx="278" cy="92" r="4" fill="#CCFF00" />
            <text x="294" y="96" fill="#E4E4E7" fontSize="10.5" fontWeight="600" className="ps-mono">
              ci.yml · ubuntu-latest | x64 | node-24
            </text>
            <rect x="536" y="82" width="58" height="20" rx="10" fill="#141414" />
            <text x="565" y="95.5" textAnchor="middle" fill="#CCFF00" fontSize="10" fontWeight="700" className="ps-mono">
              a84f91c
            </text>

            {/* Interactive CI Toolbar */}
            <rect x="236" y="114" width="368" height="40" rx="8" fill="#141414" stroke="#27272A" strokeWidth="1" />

            {/* "Run Tests" Button */}
            <g transform="translate(248, 121)">
              <rect x="0" y="0" width="96" height="26" rx="13" fill="#CCFF00" />
              <polygon points="14,8 14,18 22,13" fill="#141414" />
              <text x="57" y="16.5" textAnchor="middle" fill="#141414" fontSize="10.5" fontWeight="800">
                Run Tests
              </text>
            </g>

            {/* "Re-run Failed Jobs" Button */}
            <g transform="translate(354, 121)">
              <rect x="0" y="0" width="136" height="26" rx="13" fill="#27272A" stroke="#52525B" strokeWidth="1" />
              <text x="68" y="16.5" textAnchor="middle" fill="#FFFFFF" fontSize="10.5" fontWeight="700">
                ↻ Re-run Failed Jobs
              </text>
            </g>

            {/* "0 lines changed" badge (Scene 3) */}
            <motion.g
              transform="translate(498, 121)"
              style={{ opacity: staticScene ? (staticScene === 3 ? 1 : 0) : zeroLinesOpacity }}
            >
              <rect x="0" y="0" width="98" height="26" rx="13" fill="#27272A" stroke="#CCFF00" strokeWidth="1.2" />
              <text x="49" y="16.5" textAnchor="middle" fill="#CCFF00" fontSize="9.5" fontWeight="700" className="ps-mono">
                0 lines Δ
              </text>
            </motion.g>

            {/* Terminal Log Body */}
            <rect x="236" y="160" width="368" height="154" rx="10" fill="#0D0D0F" stroke="#27272A" strokeWidth="1" />

            <text x="248" y="180" fill="#A1A1AA" fontSize="9.8" className="ps-mono">
              $ npx vitest run demo/test/checkout.test.ts
            </text>
            <text x="248" y="198" fill="#FFFFFF" fontSize="9.8" fontWeight="600" className="ps-mono">
              demo/test/checkout.test.ts &gt; retries payment token refresh
            </text>
            <text x="248" y="215" fill="#71717A" fontSize="9.5" className="ps-mono">
              commit: a84f91c · branch: main · runner: ubuntu-latest
            </text>

            {/* SCENE 1 STATE: Running Attempt #1 */}
            <motion.g style={{ opacity: staticScene ? (staticScene === 1 ? 1 : 0) : run1StateOpacity }}>
              <rect x="250" y="232" width="340" height="6" rx="3" fill="#27272A" />
              <motion.rect
                x="250"
                y="232"
                width="340"
                height="6"
                rx="3"
                fill="#CCFF00"
                style={{
                  transformOrigin: '250px 235px',
                  scaleX: staticScene === 1 ? 0.72 : run1ProgressScale,
                }}
              />
              <rect x="250" y="250" width="150" height="24" rx="6" fill="#27272A" />
              <text x="262" y="266" fill="#CCFF00" fontSize="10.5" fontWeight="700" className="ps-mono">
                ● Attempt #1 · RUNNING
              </text>
            </motion.g>

            {/* SCENE 2 STATE: Crimson Rose FAIL */}
            <motion.g style={{ opacity: staticScene ? (staticScene === 2 ? 1 : 0) : failStateOpacity }}>
              <rect x="244" y="226" width="352" height="76" rx="8" fill="#E11D48" fillOpacity="0.14" stroke="#E11D48" strokeWidth="1.4" />
              <rect x="254" y="236" width="132" height="24" rx="6" fill="#E11D48" />
              <text x="320" y="252" textAnchor="middle" fill="#FFFFFF" fontSize="10.5" fontWeight="800" className="ps-mono">
                Attempt #1 · FAIL
              </text>
              <text x="396" y="252" fill="#FFE4E6" fontSize="10.5" fontWeight="700" className="ps-mono">
                run 14029184 #1
              </text>
              <text x="254" y="278" fill="#FDA4AF" fontSize="10" className="ps-mono">
                AssertionError: expected token refresh 200, got 503
              </text>
              <text x="254" y="293" fill="#FFE4E6" fontSize="9.5" className="ps-mono">
                PR check blocked · waiting for developer action
              </text>
            </motion.g>

            {/* SCENE 3 STATE: Acid Lime PASS + FAIL #1 -> PASS #2 */}
            <motion.g style={{ opacity: staticScene ? (staticScene === 3 ? 1 : 0) : passStateOpacity }}>
              <rect x="244" y="226" width="352" height="76" rx="8" fill="#CCFF00" fillOpacity="0.12" stroke="#CCFF00" strokeWidth="1.4" />
              <rect x="254" y="234" width="332" height="4" rx="2" fill="#27272A" />
              <motion.rect
                x="254"
                y="234"
                width="332"
                height="4"
                rx="2"
                fill="#CCFF00"
                style={{
                  transformOrigin: '254px 236px',
                  scaleX: staticScene === 3 ? 1 : run2ProgressScale,
                }}
              />
              <rect x="254" y="246" width="132" height="24" rx="6" fill="#CCFF00" />
              <text x="320" y="262" textAnchor="middle" fill="#141414" fontSize="10.5" fontWeight="800" className="ps-mono">
                Attempt #2 · PASS
              </text>
              <text x="396" y="262" fill="#CCFF00" fontSize="10.5" fontWeight="700" className="ps-mono">
                run 14029184 #2
              </text>
              <text x="254" y="288" fill="#E4E4E7" fontSize="10" className="ps-mono">
                0 lines changed · commit a84f91c passed on retry
              </text>
            </motion.g>

            {/* Click Ripples */}
            <motion.circle
              cx="296"
              cy="134"
              r="14"
              fill="none"
              stroke="#CCFF00"
              strokeWidth="2.5"
              style={{
                opacity: staticScene ? 0 : ripple1Opacity,
                scale: staticScene ? 1 : ripple1Scale,
                transformOrigin: '296px 134px',
              }}
            />
            <motion.circle
              cx="422"
              cy="134"
              r="14"
              fill="none"
              stroke="#CCFF00"
              strokeWidth="2.5"
              style={{
                opacity: staticScene ? 0 : ripple2Opacity,
                scale: staticScene ? 1 : ripple2Scale,
                transformOrigin: '422px 134px',
              }}
            />

            {/* Animated SVG Mouse Pointer */}
            <motion.g
              style={{
                opacity: staticScene ? 0 : cursorOpacity,
                x: staticScene ? 305 : cursorX,
                y: staticScene ? 134 : cursorY,
                scale: staticScene ? 1 : cursorClickScale,
              }}
            >
              <path
                d="M0 0 L0 21 L5.5 16 L10 25 L13.5 23.2 L9 14.5 L16 14.5 Z"
                fill="#141414"
                stroke="#FFFFFF"
                strokeWidth="2"
                strokeLinejoin="round"
              />
            </motion.g>
          </g>
        </svg>
      </motion.div>

      {/* Scene 2 Red Alert Badge */}
      <motion.div
        className="ps-float-badge rose"
        style={{
          top: '16px',
          right: '16px',
          opacity: staticScene ? (staticScene === 2 ? 1 : 0) : failAlertOpacity,
          y: staticScene ? 0 : failAlertY,
        }}
      >
        <span>●</span>
        <span className="ps-mono">CI Blocked · Attempt #1 FAIL</span>
      </motion.div>

      {/* Scene 3 Bold Diagnostic Pill */}
      <motion.div
        className="ps-float-badge lime"
        style={{
          bottom: '16px',
          right: '16px',
          opacity: staticScene ? (staticScene === 3 ? 1 : 0) : flipPillOpacity,
          scale: staticScene ? 1 : flipPillScale,
        }}
      >
        <span className="ps-mono">FAIL #1 → PASS #2</span>
        <span style={{ fontWeight: 600, fontSize: '11px' }}>
          Tests that fail, then pass on unchanged code
        </span>
      </motion.div>
    </div>
  );
}

/** Scene 4: Miniature Flakeprint Overview UI */
function FlakeprintOverviewPanel({
  progress,
  staticMode,
}: {
  progress?: MotionValue<number>;
  staticMode?: boolean;
}) {
  const dummy = useSpring(0.8);
  const p = progress ?? dummy;

  const card1Opacity = useTransform(p, [0.61, 0.65], [0, 1]);
  const card1Y = useTransform(p, [0.61, 0.65], [14, 0]);
  const card2Opacity = useTransform(p, [0.64, 0.68], [0, 1]);
  const card2Y = useTransform(p, [0.64, 0.68], [14, 0]);

  const state1Opacity = useTransform(p, [0.66, 0.70], [0, 1]);
  const state2Opacity = useTransform(p, [0.68, 0.72], [0, 1]);
  const state3Opacity = useTransform(p, [0.70, 0.74], [0, 1]);

  const barsScale = useTransform(p, [0.67, 0.76], [0.15, 1]);

  return (
    <div className="ps-overview-shell">
      <div className="ps-overview-banner">
        <div className="ps-overview-banner-text">
          <strong>Enter Flakeprint:</strong> Flakeprint intercepts the noise—fingerprinting every run,
          separating real regressions from flakes, and tracking recovery automatically.
        </div>
        <span className="ps-fp-chip dark ps-mono">v0.10 · Zero-infra</span>
      </div>

      <div className="ps-overview-window">
        {/* Top Metadata Strip */}
        <div className="ps-fp-meta-bar">
          <div className="ps-fp-brand">
            <img
              src="/flakeprint-logo.png"
              alt="Flakeprint logo"
              style={{ width: '22px', height: '22px', borderRadius: '50%', objectFit: 'cover' }}
            />
            <span>Flakeprint Overview</span>
          </div>
          <div className="ps-fp-chips ps-mono">
            <span className="ps-fp-chip dark">Example data</span>
            <span className="ps-fp-chip">Branch: flakeprint-data</span>
            <span className="ps-fp-chip">Shards (9)</span>
            <span className="ps-fp-chip">Tests (47)</span>
          </div>
        </div>

        {/* Main Overview Grid */}
        <div className="ps-ov-grid">
          <div className="ps-ov-left">
            {/* Same-Commit Flakes */}
            <div>
              <div className="ps-ov-section-label">Same-Commit Flakes (2)</div>
              <div className="ps-ov-cards-2">
                <motion.div
                  className="ps-ui-card active-dark"
                  style={staticMode ? undefined : { opacity: card1Opacity, y: card1Y }}
                >
                  <div className="ps-ui-kicker">Confirmed flaky · Sample run</div>
                  <div className="ps-ui-main">
                    <span className="ps-ui-name ps-mono">checkout.test.ts</span>
                    <span className="ps-ui-num ps-mono">50%</span>
                  </div>
                  <span className="ps-ui-pill ps-mono">FAIL #1 → PASS #2</span>
                </motion.div>

                <motion.div
                  className="ps-ui-card lime"
                  style={staticMode ? undefined : { opacity: card2Opacity, y: card2Y }}
                >
                  <div className="ps-ui-kicker">Suspected flaky · Surefire</div>
                  <div className="ps-ui-main">
                    <span className="ps-ui-name ps-mono">SessionStoreTest</span>
                    <span className="ps-ui-num ps-mono">1×</span>
                  </div>
                  <span className="ps-ui-pill ps-mono">Intra-run retry</span>
                </motion.div>
              </div>
            </div>

            {/* Tracked States Mini-Row */}
            <div>
              <div className="ps-ov-section-label">Tracked States (3)</div>
              <div className="ps-ov-cards-3">
                <motion.div
                  className="ps-ui-card rose-tint"
                  style={staticMode ? undefined : { opacity: state1Opacity }}
                >
                  <div className="ps-ui-kicker">New failure</div>
                  <div className="ps-ui-main">
                    <span className="ps-ui-name ps-mono">parser.test.ts</span>
                    <span className="ps-ui-num ps-mono">1×</span>
                  </div>
                  <span className="ps-ui-pill rose">Needs re-run</span>
                </motion.div>

                <motion.div
                  className="ps-ui-card"
                  style={staticMode ? undefined : { opacity: state2Opacity }}
                >
                  <div className="ps-ui-kicker">Broken</div>
                  <div className="ps-ui-main">
                    <span className="ps-ui-name ps-mono">auth.test.ts</span>
                    <span className="ps-ui-num ps-mono">3×</span>
                  </div>
                  <span className="ps-ui-pill ps-mono">broken-min-runs: 2</span>
                </motion.div>

                <motion.div
                  className="ps-ui-card"
                  style={staticMode ? undefined : { opacity: state3Opacity }}
                >
                  <div className="ps-ui-kicker">Recovering</div>
                  <div className="ps-ui-main">
                    <span className="ps-ui-name ps-mono">shard.test.ts</span>
                    <span className="ps-ui-num ps-mono">2/5</span>
                  </div>
                  <span className="ps-ui-pill ps-mono">recovery-runs: 5</span>
                </motion.div>
              </div>
            </div>
          </div>

          {/* Right-Side Live Metrics Strip */}
          <div className="ps-ov-right">
            <div className="ps-stat-strip-card lime">
              <div>
                <div className="ps-stat-strip-label">Healthy rate</div>
                <div className="ps-stat-strip-val ps-mono">89% (42/47)</div>
              </div>
            </div>

            <div className="ps-stat-strip-card black">
              <div>
                <div className="ps-stat-strip-label">Recovery streak</div>
                <div className="ps-stat-strip-val ps-mono">40% (2/5 runs)</div>
              </div>
            </div>

            <div className="ps-activity-card">
              <div className="ps-activity-head">
                <span>Attempt activity</span>
                <span className="ps-mono" style={{ fontSize: '10.5px', color: '#71717A' }}>
                  Run #1–#5
                </span>
              </div>
              <div className="ps-bars-grid">
                {ATTEMPT_BARS.map((bar) => (
                  <div key={bar.run} className="ps-bar-col">
                    <div className="ps-bar-stack">
                      <motion.div
                        className="ps-bar-seg"
                        style={{
                          height: `${bar.topH}%`,
                          background: bar.topColor,
                          scaleY: staticMode ? 1 : barsScale,
                        }}
                      />
                      <motion.div
                        className="ps-bar-seg"
                        style={{
                          height: `${bar.botH}%`,
                          background: bar.botColor,
                          scaleY: staticMode ? 1 : barsScale,
                        }}
                      />
                    </div>
                    <span className="ps-bar-label ps-mono">{bar.run}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Scene 5: 3-Column Business & Developer Impact Grid */
function ImpactGridPanel() {
  return (
    <div className="ps-impact-shell">
      <div className="ps-impact-head">
        <div>
          <h3 className="ps-impact-title">Built for high-velocity engineering teams</h3>
          <p className="ps-impact-sub">
            Deterministic classification replaces guesswork: every verdict comes with the runs that prove it.
          </p>
        </div>
        <span className="ps-fp-chip dark ps-mono">Same-commit intelligence</span>
      </div>

      <div className="ps-impact-grid">
        {/* Column 1: Cut CI Compute Cost */}
        <article className="ps-impact-card black">
          <div className="ps-impact-card-top">
            <div className="ps-impact-icon" aria-hidden="true">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
                <path d="M3 7L9 13L13 9L21 17" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M15 17H21V11" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </div>
          </div>
          <div>
            <h4 className="ps-impact-card-title">Cut CI Compute Cost</h4>
            <p className="ps-impact-card-desc">
              Retry only the failed tests, skip retries for deterministic failures, and see the CI minutes flaky tests cost.
            </p>
          </div>
          <div className="ps-impact-card-foot ps-mono">
            <span className="ps-impact-chip">Smart retry</span>
            <span className="ps-impact-chip">CI minutes lost</span>
          </div>
        </article>

        {/* Column 2: Save Engineering Time */}
        <article className="ps-impact-card white">
          <div className="ps-impact-card-top">
            <div className="ps-impact-icon" aria-hidden="true">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
                <circle cx="12" cy="13" r="8" stroke="currentColor" strokeWidth="2.1" />
                <path d="M12 9V13L14.8 14.8" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
                <path d="M9 3H15" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
              </svg>
            </div>
          </div>
          <div>
            <h4 className="ps-impact-card-title">Save Engineering Time</h4>
            <p className="ps-impact-card-desc">
              Every finding links the failed and the passed attempt, with the error fingerprint and the job logs.
            </p>
          </div>
          <div className="ps-impact-card-foot ps-mono">
            <span className="ps-impact-chip">Evidence links</span>
            <span className="ps-impact-chip">Error fingerprints</span>
          </div>
        </article>

        {/* Column 3: Eliminate Repeated Effort */}
        <article className="ps-impact-card lime">
          <div className="ps-impact-card-top">
            <div className="ps-impact-icon" aria-hidden="true">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
                <path d="M12 3L19 6V11.5C19 15.8 16 19.3 12 21C8 19.3 5 15.8 5 11.5V6L12 3Z" stroke="currentColor" strokeWidth="2.1" strokeLinejoin="round" />
                <path d="M9 12.2L11.2 14.4L15.4 9.8" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </div>
          </div>
          <div>
            <h4 className="ps-impact-card-title">Eliminate Repeated Effort</h4>
            <p className="ps-impact-card-desc">
              Automated decision rules (<code className="ps-mono">broken-min-runs</code>{' '}
              and{' '}
              <code className="ps-mono">recovery-runs</code>) classify every test, so nobody re-investigates the same flake.
            </p>
          </div>
          <div className="ps-impact-card-foot ps-mono">
            <span className="ps-impact-chip">Auto-classified</span>
            <span className="ps-impact-chip">In-flow merges</span>
          </div>
        </article>
      </div>

      {/* Subtle closing line: smiling developer at green, healthy dashboard */}
      <div className="ps-closing-strip">
        <div className="ps-closing-left">
          <svg width="44" height="44" viewBox="0 0 48 48" fill="none" aria-hidden="true">
            <circle cx="24" cy="24" r="23" fill="#F8F8F7" stroke="#E4E4E7" />
            <path d="M12 42 C12 34, 36 34, 36 42" fill="#141414" />
            <circle cx="24" cy="21" r="10.5" fill="#FDE7D6" stroke="#141414" strokeWidth="1.8" />
            <path d="M13.5 19.5 C14 11.5, 34 11.5, 34.5 19.5 C31 15, 17 15, 13.5 19.5 Z" fill="#141414" />
            <circle cx="20.5" cy="21" r="1.4" fill="#141414" />
            <circle cx="27.5" cy="21" r="1.4" fill="#141414" />
            <path d="M20 25.5 Q24 29 28 25.5" fill="none" stroke="#141414" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
          <div>
            <div style={{ fontSize: '13.5px', fontWeight: 700, color: '#141414' }}>
              Calm builds. Confident merges.
            </div>
            <div style={{ fontSize: '12px', color: '#52525B' }}>
              Developers ship on the first green signal while Flakeprint tracks every flip in the background.
            </div>
          </div>
        </div>

        <div className="ps-closing-health ps-mono">
          <span>●</span>
          <span>Healthy · every flip tracked</span>
        </div>
      </div>
    </div>
  );
}

export function PipelineScrollytelling({ onSkip }: PipelineScrollytellingProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [activeStep, setActiveStep] = useState(0);

  const { scrollYProgress } = useScroll({
    target: trackRef,
    offset: ['start start', 'end end'],
  });

  const smoothProgress = useSpring(scrollYProgress, {
    stiffness: 180,
    damping: 30,
    restDelta: 0.001,
  });

  useMotionValueEvent(smoothProgress, 'change', (latest) => {
    const nextStep = getStepIndex(latest);
    if (nextStep !== activeStep) {
      setActiveStep(nextStep);
    }
  });

  // Scroll-to-step helper for clickable progress pills
  function scrollToStep(targetProgress: number) {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const docTop = window.scrollY + rect.top;
    const maxScrollable = Math.max(1, el.offsetHeight - window.innerHeight);
    window.scrollTo({
      top: docTop + maxScrollable * targetProgress,
      behavior: 'smooth',
    });
  }

  // Layer opacities & transforms (GPU-only)
  const splitLayerOpacity = useTransform(smoothProgress, [0, 0.56, 0.62], [1, 1, 0]);
  const splitLayerScale = useTransform(smoothProgress, [0.56, 0.62], [1, 1.05]);
  const splitPointerEvents = activeStep <= 2 ? 'auto' : 'none';

  // Copy card cross-fades within Scenes 1-3
  const copy1Opacity = useTransform(smoothProgress, [0, 0.17, 0.22], [1, 1, 0]);
  const copy1Y = useTransform(smoothProgress, [0, 0.17, 0.22], [0, 0, -18]);

  const copy2Opacity = useTransform(smoothProgress, [0.18, 0.23, 0.37, 0.42], [0, 1, 1, 0]);
  const copy2Y = useTransform(smoothProgress, [0.18, 0.23, 0.37, 0.42], [18, 0, 0, -18]);

  const copy3Opacity = useTransform(smoothProgress, [0.38, 0.43, 0.57, 0.62], [0, 1, 1, 0]);
  const copy3Y = useTransform(smoothProgress, [0.38, 0.43, 0.57, 0.62], [18, 0, 0, -18]);

  // Scene 4 Overview layer
  const overviewOpacity = useTransform(smoothProgress, [0.58, 0.64, 0.79, 0.84], [0, 1, 1, 0]);
  const overviewScale = useTransform(smoothProgress, [0.58, 0.64, 0.79, 0.84], [0.92, 1, 1, 0.96]);

  // Scene 5 Impact layer
  const impactOpacity = useTransform(smoothProgress, [0.80, 0.86, 1], [0, 1, 1]);
  const impactY = useTransform(smoothProgress, [0.80, 0.86], [24, 0]);

  const currentStep = STEPS[activeStep] ?? STEPS[0]!;
  const contextDotClass =
    activeStep === 1 ? ' fail' : activeStep >= 2 ? ' pass' : '';
  const contextLabel =
    activeStep === 0
      ? 'ci.yml · Running #1'
      : activeStep === 1
        ? 'run 14029184 #1 · FAIL'
        : activeStep === 2
          ? '0 lines Δ · PASS #2'
          : activeStep === 3
            ? 'fp_9a4c2e1b · Tracked'
            : 'Healthy · Ready';

  return (
    <section className="ps-section" aria-label="How Flakeprint works along the pipeline">
      <div className="ps-header">
        <div>
          <span className="ps-eyebrow">Pipeline Scrollytelling · Scroll to Explore</span>
          <h2 className="ps-title">How Flakeprint works along the pipeline</h2>
        </div>
        {onSkip && (
          <button type="button" className="ps-skip-btn" onClick={onSkip}>
            <span>Skip Story</span>
            <span>↓</span>
          </button>
        )}
      </div>

      {/* === DESKTOP STICKY SCROLLYTELLING === */}
      <div ref={trackRef} className="ps-desktop-track">
        <div className="ps-sticky-viewport">
          <div className="ps-stage-frame">
            {/* Top Step Progress Indicator (Steps 01-05) */}
            <div className="ps-topbar">
              <div className="ps-step-badge ps-mono">
                <span className="ps-step-badge-num">{currentStep.num} / 05</span>
                <span style={{ fontFamily: 'inherit', fontWeight: 600 }}>{currentStep.label}</span>
              </div>

              <div className="ps-progress-nav">
                <div className="ps-progress-track">
                  <motion.div className="ps-progress-fill" style={{ scaleX: smoothProgress }} />
                </div>
                <div className="ps-step-pills">
                  {STEPS.map((step, idx) => (
                    <button
                      key={step.num}
                      type="button"
                      className={`ps-step-pill-btn${activeStep === idx ? ' active' : activeStep > idx ? ' passed' : ''}`}
                      onClick={() => scrollToStep(step.targetProgress)}
                    >
                      <span className="ps-step-pill-dot" />
                      <span className="ps-mono">{step.num}</span>
                      <span>{step.short}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="ps-context-chip ps-mono">
                <span className={`ps-context-dot${contextDotClass}`} />
                <span>{contextLabel}</span>
              </div>
            </div>

            {/* Stage Body */}
            <div className="ps-stage-body">
              {/* SCENES 1–3 LAYER (Full Horizontal Width) */}
              <motion.div
                className="ps-layer"
                style={{
                  opacity: splitLayerOpacity,
                  scale: splitLayerScale,
                  pointerEvents: splitPointerEvents,
                }}
              >
                <div className="ps-full-stage">
                  {/* Compact Top Narrative Strip */}
                  <div className="ps-caption-strip">
                    {/* Scene 1 Caption */}
                    <motion.div
                      className="ps-caption-item"
                      style={{ opacity: copy1Opacity, y: copy1Y }}
                    >
                      <div className="ps-caption-left">
                        <span className="ps-copy-tag ps-mono">01 · First Run</span>
                        <p className="ps-caption-quote">
                          “A developer pushes clean code and triggers the CI pipeline...”
                        </p>
                      </div>
                      <div className="ps-caption-meta ps-mono">
                        <span className="ps-meta-pill">ci.yml</span>
                        <span className="ps-meta-pill">ubuntu-latest | node-24</span>
                        <span className="ps-meta-pill">a84f91c</span>
                      </div>
                    </motion.div>

                    {/* Scene 2 Caption */}
                    <motion.div
                      className="ps-caption-item"
                      style={{ opacity: copy2Opacity, y: copy2Y }}
                    >
                      <div className="ps-caption-left">
                        <span className="ps-copy-tag rose ps-mono">02 · Unexpected Fail</span>
                        <p className="ps-caption-quote">
                          “The build fails out of nowhere—blocking the PR and breaking focus.”
                        </p>
                      </div>
                      <div className="ps-caption-meta ps-mono">
                        <span className="ps-meta-pill rose">Attempt #1 · FAIL</span>
                        <span className="ps-meta-pill">run 14029184 #1</span>
                      </div>
                    </motion.div>

                    {/* Scene 3 Caption */}
                    <motion.div
                      className="ps-caption-item"
                      style={{ opacity: copy3Opacity, y: copy3Y }}
                    >
                      <div className="ps-caption-left">
                        <span className="ps-copy-tag lime ps-mono">03 · The Flake</span>
                        <p className="ps-caption-quote">
                          “Nothing in the code changed. The exact same commit passes on retry—wasting CI minutes and trust.”
                        </p>
                      </div>
                      <div className="ps-caption-meta ps-mono">
                        <span className="ps-meta-pill">0 lines Δ · a84f91c</span>
                        <span className="ps-meta-pill lime">FAIL #1 → PASS #2</span>
                      </div>
                    </motion.div>
                  </div>

                  {/* Full-Width Visual Stage (Developer + Matte-Black Laptop + Cursor) */}
                  <div className="ps-visual-col">
                    <DeveloperLaptopStage progress={smoothProgress} />
                  </div>
                </div>
              </motion.div>

              {/* SCENE 4 LAYER: Enter Flakeprint (Live UI Workflow) */}
              <motion.div
                className="ps-layer"
                style={{
                  opacity: overviewOpacity,
                  scale: overviewScale,
                  pointerEvents: activeStep === 3 ? 'auto' : 'none',
                }}
              >
                <FlakeprintOverviewPanel progress={smoothProgress} />
              </motion.div>

              {/* SCENE 5 LAYER: Business & Developer Impact */}
              <motion.div
                className="ps-layer"
                style={{
                  opacity: impactOpacity,
                  y: impactY,
                  pointerEvents: activeStep === 4 ? 'auto' : 'none',
                }}
              >
<ImpactGridPanel />
              </motion.div>
            </div>
          </div>
        </div>
      </div>

      {/* === MOBILE STACKED FALLBACK (< 960px) === */}
      <div className="ps-mobile-stack">
        <article className="ps-mobile-card">
          <span className="ps-copy-tag ps-mono">01 · First Run</span>
          <h3 className="ps-copy-heading">The Developer &amp; First Run</h3>
          <p className="ps-copy-quote">“A developer pushes clean code and triggers the CI pipeline...”</p>
          <div className="ps-visual-col" style={{ height: '240px' }}>
            <DeveloperLaptopStage staticScene={1} />
          </div>
        </article>

        <article className="ps-mobile-card">
          <span className="ps-copy-tag rose ps-mono">02 · Unexpected Fail</span>
          <h3 className="ps-copy-heading">The Unexpected Failure</h3>
          <p className="ps-copy-quote">“The build fails out of nowhere—blocking the PR and breaking focus.”</p>
          <div className="ps-visual-col" style={{ height: '240px' }}>
            <DeveloperLaptopStage staticScene={2} />
          </div>
        </article>

        <article className="ps-mobile-card">
          <span className="ps-copy-tag lime ps-mono">03 · The Flake</span>
          <h3 className="ps-copy-heading">Same Code, Different Result</h3>
          <p className="ps-copy-quote">
            “Nothing in the code changed. The exact same commit passes on retry—wasting CI minutes and trust.”
          </p>
          <div className="ps-visual-col" style={{ height: '240px' }}>
            <DeveloperLaptopStage staticScene={3} />
          </div>
        </article>

        <article className="ps-mobile-card">
          <span className="ps-copy-tag ps-mono">04 · Enter Flakeprint</span>
          <FlakeprintOverviewPanel staticMode />
        </article>

        <article className="ps-mobile-card">
          <span className="ps-copy-tag lime ps-mono">05 · Impact</span>
          <ImpactGridPanel />
        </article>
      </div>
    </section>
  );
}
