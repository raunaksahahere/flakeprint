import { analyze } from './classify.ts';
import { buildResults, countResults, jobKey, settingsKey } from './record.ts';
import { buildTestStats } from './stats.ts';
import type { AttemptShard, ParsedTestCase, TestSettings } from './types.ts';

/** Deterministic PRNG (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SimConfig {
  seed: number;
  tests: number;
  /** Fraction of tests that are flaky, with a per-execution failure probability drawn from `flakeRates`. */
  flakyFraction: number;
  flakeRates: number[];
  /** Fraction of tests that become broken (always fail) from a random commit on. */
  brokenFraction: number;
  commits: number;
  /** Re-run failed jobs up to this many times per commit (like "Re-run failed jobs"). */
  maxRetries: number;
}

export interface SimTruth {
  testId: string;
  kind: 'flaky' | 'broken' | 'healthy';
  p: number;
  brokenFrom?: number;
}

const SETTINGS: TestSettings = { workflow: '.github/workflows/ci.yml', job: 'test', os: 'Linux', arch: 'X64' };

/** Generate shards for a synthetic suite with known ground truth. */
export function simulate(cfg: SimConfig): { shards: AttemptShard[]; truth: SimTruth[] } {
  const r = rng(cfg.seed);
  const truth: SimTruth[] = [];
  for (let i = 0; i < cfg.tests; i++) {
    const testId = `sim.test.ts::sim::t${i}`;
    const u = r();
    if (u < cfg.flakyFraction) truth.push({ testId, kind: 'flaky', p: cfg.flakeRates[Math.floor(r() * cfg.flakeRates.length)]! });
    else if (u < cfg.flakyFraction + cfg.brokenFraction) truth.push({ testId, kind: 'broken', p: 1, brokenFrom: Math.floor(r() * cfg.commits) });
    else truth.push({ testId, kind: 'healthy', p: 0 });
  }
  const shards: AttemptShard[] = [];
  let runId = 1000;
  const t0 = Date.UTC(2026, 9, 1);
  for (let c = 0; c < cfg.commits; c++) {
    const sha = (c + 1).toString(16).padStart(40, '0');
    runId++;
    for (let attempt = 1; attempt <= 1 + cfg.maxRetries; attempt++) {
      const cases: ParsedTestCase[] = truth.map((t, i) => {
        const fails = t.kind === 'broken' ? c >= t.brokenFrom! : r() < t.p;
        return {
          suitePath: ['sim'],
          classname: 'sim',
          name: `t${i}`,
          file: 'sim.test.ts',
          durationMs: 50 + Math.floor(r() * 200),
          outcome: fails ? 'failed' : 'passed',
          ...(fails ? { message: t.kind === 'broken' ? 'expected 1 to be 2' : 'Timeout of 2000ms exceeded' } : {}),
          reruns: [],
          properties: {},
        } satisfies ParsedTestCase;
      });
      const results = buildResults([{ cases, warnings: [] }]);
      const counts = countResults(results);
      const run = `https://github.com/sim/repo/actions/runs/${runId}`;
      shards.push({
        attempt: {
          schema: 'flakeprint.attempt/v1',
          detectorVersion: 'sim',
          repo: 'sim/repo',
          sha,
          ref: 'refs/heads/main',
          event: 'push',
          runId: String(runId),
          runAttempt: attempt,
          workflow: SETTINGS.workflow,
          job: SETTINGS.job,
          jobKey: jobKey(SETTINGS),
          settings: SETTINGS,
          settingsKey: settingsKey(SETTINGS),
          links: { run, attempt: `${run}/attempts/${attempt}` },
          testOutcome: counts.failed ? 'failure' : 'success',
          recordedAt: new Date(t0 + c * 3_600_000 + attempt * 60_000).toISOString(),
          counts,
          reports: [],
        },
        results,
      });
      if (!counts.failed) break;
    }
  }
  return { shards, truth };
}

export interface SimMetrics {
  /** Same-commit detector: precision/recall of "confirmed flaky at least once". */
  detector: { precision: number; recall: number; falsePositives: number; truePositives: number; flaky: number; meanLatencyCommits: number | null; brokenCalledFlaky: number };
  /** Score threshold sweep: call a test flaky when the posterior lower bound ≥ threshold. */
  sweep: Array<{ threshold: number; precision: number; recall: number }>;
  /** Mean absolute error of the posterior mean vs the true rate, for flaky tests with a shown score. */
  rateMae: number | null;
}

export function evaluate(sim: { shards: AttemptShard[]; truth: SimTruth[] }, thresholds = [0, 0.01, 0.02, 0.05, 0.1]): SimMetrics {
  const truth = new Map(sim.truth.map((t) => [t.testId, t]));
  const shas = [...new Set(sim.shards.map((s) => s.attempt.sha))];
  const firstDetected = new Map<string, number>();
  for (let i = 0; i < shas.length; i++) {
    const rep = analyze(sim.shards, { repo: 'sim/repo', sha: shas[i]! });
    for (const f of rep.findings) if (f.state === 'confirmed-flaky' && !firstDetected.has(f.testId)) firstDetected.set(f.testId, i);
  }
  const flaky = sim.truth.filter((t) => t.kind === 'flaky');
  const tp = [...firstDetected.keys()].filter((id) => truth.get(id)?.kind === 'flaky').length;
  const fp = firstDetected.size - tp;
  const brokenCalledFlaky = [...firstDetected.keys()].filter((id) => truth.get(id)?.kind === 'broken').length;
  const lat = flaky.filter((t) => firstDetected.has(t.testId)).map((t) => firstDetected.get(t.testId)! + 1);
  const stats = buildTestStats(sim.shards, { minRuns: 5 });
  const sweep = thresholds.map((threshold) => {
    const called = stats.filter((s) => s.flakeRate.shown && s.flakeRate.lower >= threshold && s.flipCommits > 0);
    const ctp = called.filter((s) => truth.get(s.testId)?.kind === 'flaky').length;
    return { threshold, precision: called.length ? ctp / called.length : 1, recall: flaky.length ? ctp / flaky.length : 1 };
  });
  const errs = stats.filter((s) => s.flakeRate.shown && truth.get(s.testId)?.kind === 'flaky').map((s) => Math.abs(s.flakeRate.mean - truth.get(s.testId)!.p));
  return {
    detector: {
      precision: firstDetected.size ? tp / firstDetected.size : 1,
      recall: flaky.length ? tp / flaky.length : 1,
      falsePositives: fp,
      truePositives: tp,
      flaky: flaky.length,
      meanLatencyCommits: lat.length ? lat.reduce((a, b) => a + b, 0) / lat.length : null,
      brokenCalledFlaky,
    },
    sweep,
    rateMae: errs.length ? errs.reduce((a, b) => a + b, 0) / errs.length : null,
  };
}
