import type { TestStats } from './stats.ts';

export interface FlakeRisk {
  /** P(at least one known flaky test fails in one run of this suite). */
  probability: number;
  /** Expected number of re-runs before a fully green run (geometric). */
  expectedReruns: number;
  contributors: Array<{ testId: string; name: string; rate: number }>;
  explanation: string;
}

/**
 * Predict how likely a run is to be hit by a known flake, from per-test posterior flake rates
 * (independence assumed; shown as an estimate). Only tests with a shown score contribute.
 */
export function predictFlakeRisk(stats: TestStats[], testIds?: Set<string>): FlakeRisk {
  const contrib = stats
    .filter((s) => s.flakeRate.shown && s.flipCommits > 0 && (!testIds || testIds.has(s.testId)))
    .map((s) => ({ testId: s.testId, name: s.name, rate: s.flakeRate.mean }))
    .sort((a, b) => b.rate - a.rate);
  const pass = contrib.reduce((p, c) => p * (1 - c.rate), 1);
  const probability = 1 - pass;
  const expectedReruns = pass > 0 ? probability / pass : Infinity;
  const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
  return {
    probability,
    expectedReruns,
    contributors: contrib.slice(0, 10),
    explanation: contrib.length
      ? `Estimated ${pct(probability)} chance that a run fails because of at least one of ${contrib.length} known flaky test(s) (independent posterior flake rates; top: ${contrib.slice(0, 3).map((c) => `${c.name} ${pct(c.rate)}`).join(', ')}).`
      : 'No known flaky tests with enough evidence; no flake risk estimated.',
  };
}
