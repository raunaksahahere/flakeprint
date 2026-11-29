'use client';

import { useState } from 'react';

export interface ProjectCardItem {
  fullName: string;
  href: string;
  subtitle: string;
  healthyRateLabel: string;
  search: string;
  metrics?: {
    flaky: number;
    broken: number;
    attempts: number;
    lastRun: string;
  };
  cta?: string;
}

export function ProjectGrid({
  items,
  variant,
  ariaLabel,
  searchGroup,
  initialLimit = 4,
}: {
  items: ProjectCardItem[];
  variant: 'lime' | 'unadded';
  ariaLabel: string;
  searchGroup: string;
  initialLimit?: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const hasMore = items.length > initialLimit;
  const visible = expanded || !hasMore ? items : items.slice(0, initialLimit);

  return (
    <>
      <div className="projects-2col" aria-label={ariaLabel}>
        {visible.map((item) => (
          <a key={item.fullName} className={`project-card ${variant}`} href={item.href} data-search={item.search} data-search-group={searchGroup}>
            <div className="project-card-head">
              <div style={{ minWidth: 0 }}>
                <div className="project-card-name">{item.fullName}</div>
                <div className="project-card-suite">{item.subtitle}</div>
              </div>
              <div className="card-big-num tabular">{item.healthyRateLabel}</div>
            </div>
            <div className="project-metrics tabular">
              {item.metrics ? (
                <>
                  <span>Flaky: {item.metrics.flaky}</span>
                  <span>Broken: {item.metrics.broken}</span>
                  <span>Shards: {item.metrics.attempts}</span>
                  <span>Last run: {item.metrics.lastRun}</span>
                </>
              ) : null}
              {item.cta ? <span>{item.cta}</span> : null}
            </div>
          </a>
        ))}
      </div>
      {hasMore ? (
        <div className="more-projects-row">
          <button type="button" className="more-projects-btn" onClick={() => setExpanded((v) => !v)} aria-expanded={expanded}>
            {expanded ? 'Show less' : `More projects (${items.length - initialLimit} more)`}
          </button>
        </div>
      ) : null}
    </>
  );
}
