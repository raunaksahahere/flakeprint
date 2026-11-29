'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

/**
 * The Flakeprint loader, shown from the moment an internal link is followed until the next page
 * (rendered on the server from GitHub data) replaces this one.
 */
export function PageLoader() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.('a');
      if (!a || a.target || a.hasAttribute('download')) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin || url.pathname.startsWith('/api/')) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      setVisible(true);
    }
    // Coming back through the back/forward cache must not leave the overlay up.
    const onShow = () => setVisible(false);
    document.addEventListener('click', onClick);
    window.addEventListener('pageshow', onShow);
    return () => {
      document.removeEventListener('click', onClick);
      window.removeEventListener('pageshow', onShow);
    };
  }, []);

  if (!visible) return null;

  return createPortal(
    <div className="page-loader-overlay" role="status" aria-label="Loading Flakeprint">
      <div className="fp-logo-loader">
        <svg
          viewBox="0 0 220 220"
          className="fp-logo-svg"
          fill="none"
          aria-hidden="true"
        >
          {/* Outer rotating loader arc */}
          <circle
            cx="110"
            cy="110"
            r="100"
            stroke="#141414"
            strokeWidth="3"
            strokeOpacity="0.12"
          />
          <circle
            cx="110"
            cy="110"
            r="100"
            stroke="#141414"
            strokeWidth="3.5"
            strokeLinecap="round"
            strokeDasharray="160 470"
            className="fp-outer-arc"
          />
          <circle
            cx="110"
            cy="110"
            r="100"
            stroke="#E11D48"
            strokeWidth="3.5"
            strokeLinecap="round"
            strokeDasharray="95 535"
            strokeDashoffset="-220"
            className="fp-outer-arc-rose"
          />

          {/* Crimson Rose Orbital Ring (behind head & laptop) */}
          <g transform="rotate(-24 110 124)">
            <ellipse
              cx="110"
              cy="124"
              rx="86"
              ry="24"
              stroke="#141414"
              strokeWidth="12"
              strokeLinecap="round"
              pathLength="100"
              className="fp-stroke-draw fp-delay-1"
            />
            <ellipse
              cx="110"
              cy="124"
              rx="86"
              ry="24"
              stroke="#E11D48"
              strokeWidth="7"
              strokeLinecap="round"
              pathLength="100"
              className="fp-stroke-draw fp-delay-1"
            />
          </g>

          {/* White Cat-Eared Hood (animated black stroke) */}
          <path
            d="M54 134 C44 114, 48 84, 62 68 L60 42 C60 36, 67 34, 73 39 L91 53 C103 49, 117 49, 129 53 L147 39 C153 34, 160 36, 160 42 L158 68 C172 84, 176 114, 166 134 Z"
            fill="#FFFFFF"
            stroke="#141414"
            strokeWidth="4.2"
            strokeLinejoin="round"
            pathLength="100"
            className="fp-stroke-draw"
          />

          {/* Matte Black Visor Face */}
          <ellipse
            cx="110"
            cy="98"
            rx="44"
            ry="32"
            fill="#141414"
            stroke="#141414"
            strokeWidth="3"
          />

          {/* Acid Lime </> Code Symbols (animated stroke draw) */}
          <g className="fp-code-group">
            <path
              d="M88 88 L75 98 L88 108"
              stroke="#CCFF00"
              strokeWidth="6"
              strokeLinecap="round"
              strokeLinejoin="round"
              pathLength="100"
              className="fp-stroke-draw fp-delay-2"
            />
            <path
              d="M116 82 L104 114"
              stroke="#CCFF00"
              strokeWidth="6"
              strokeLinecap="round"
              pathLength="100"
              className="fp-stroke-draw fp-delay-3"
            />
            <path
              d="M132 88 L145 98 L132 108"
              stroke="#CCFF00"
              strokeWidth="6"
              strokeLinecap="round"
              strokeLinejoin="round"
              pathLength="100"
              className="fp-stroke-draw fp-delay-4"
            />
          </g>

          {/* Acid Lime 4-Point Sparkle */}
          <g className="fp-sparkle" style={{ transformOrigin: '175px 62px' }}>
            <path
              d="M175 44 C177 56, 181 60, 193 62 C181 64, 177 68, 175 80 C173 68, 169 64, 157 62 C169 60, 173 56, 175 44 Z"
              fill="#CCFF00"
              stroke="#141414"
              strokeWidth="3.2"
              strokeLinejoin="round"
            />
          </g>

          {/* Laptop Lid & Base (foreground) */}
          <path
            d="M55 130 H165 C169 130, 171 134, 170 139 L161 174 H59 L50 139 C49 134, 51 130, 55 130 Z"
            fill="#FFFFFF"
            stroke="#141414"
            strokeWidth="4"
            strokeLinejoin="round"
            pathLength="100"
            className="fp-stroke-draw fp-delay-1"
          />
          <path
            d="M60 136 H160 L153 169 H67 Z"
            fill="#141414"
          />
          {/* Laptop Base Lip */}
          <path
            d="M36 174 H184 C184 180, 178 183, 170 183 H50 C42 183, 36 180, 36 174 Z"
            fill="#FFFFFF"
            stroke="#141414"
            strokeWidth="3.6"
            strokeLinejoin="round"
            pathLength="100"
            className="fp-stroke-draw fp-delay-2"
          />

          {/* White Circle + Octocat Silhouette Stroke on Laptop Lid */}
          <circle cx="110" cy="153" r="14" fill="#FFFFFF" />
          <path
            d="M104 166 V159 C100 158, 99 154, 101 150 L101 145 L105 147.5 C108 146.7, 112 146.7, 115 147.5 L119 145 L119 150 C121 154, 120 158, 116 159 V166"
            fill="#141414"
            stroke="#141414"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          <path
            d="M104 161 C100 162, 99 159, 97 158"
            stroke="#141414"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
      </div>
      <span className="page-loader-text">Loading Flakeprint…</span>
    </div>,
    document.body,
  );
}
