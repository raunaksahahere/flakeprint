/**
 * Measures data-branch storage growth and per-run analysis overhead. Writes docs/storage.md.
 * Run: node scripts/storage.ts
 */
import { writeFileSync } from 'node:fs';
import { analyze, buildTestStats, encodeShard, encodeSnapshot, simulate } from '../packages/core/src/index.ts';

const out: string[] = ['# Data-branch storage and overhead', '', `Measured by \`node scripts/storage.ts\` on ${new Date().toISOString().slice(0, 10)} (Node ${process.versions.node}). Synthetic suites from the simulation module: 10% flaky tests, 2 re-runs allowed, so some runs have 2–3 attempts.`, ''];
out.push('| Tests per run | Runs | Attempts (shards) | Total shard size | Per attempt | Per 1,000 runs | One snapshot of all runs | Snapshot / shards |');
out.push('|---|---|---|---|---|---|---|---|');
const kb = (b: number) => `${(b / 1024).toFixed(1)} KB`;
const mb = (b: number) => `${(b / 1024 / 1024).toFixed(2)} MB`;
const timing: string[] = [];
for (const tests of [50, 300, 1000]) {
  const runs = 1000;
  const sim = simulate({ seed: 3, tests, flakyFraction: 0.1, flakeRates: [0.02, 0.05, 0.1], brokenFraction: 0.02, commits: runs, maxRetries: 2 });
  const sizes = sim.shards.map((s) => encodeShard(s).length);
  const total = sizes.reduce((a, b) => a + b, 0);
  const snap = encodeSnapshot(sim.shards).length;
  out.push(`| ${tests} | ${runs} | ${sim.shards.length} | ${mb(total)} | ${kb(total / sim.shards.length)} | ${mb((total / runs) * 1000)} | ${mb(snap)} | ${((snap / total) * 100).toFixed(0)}% |`);

  // Per-run overhead: what the Action does after tests — encode one shard + analyze with 200 shards of history.
  const history = sim.shards.slice(-201);
  const t0 = performance.now();
  for (let i = 0; i < 5; i++) {
    encodeShard(history[history.length - 1]!);
    analyze(history, { repo: 'sim/repo', sha: history[history.length - 1]!.attempt.sha });
  }
  const perRun = (performance.now() - t0) / 5;
  const t1 = performance.now();
  buildTestStats(sim.shards);
  const statsMs = performance.now() - t1;
  timing.push(`| ${tests} | ${perRun.toFixed(0)} ms | ${statsMs.toFixed(0)} ms |`);
}
out.push('');
out.push('## CPU overhead');
out.push('');
out.push('| Tests per run | Action analysis per run (encode + analyze with 200 history shards) | Dashboard stats over all 1,000 runs |');
out.push('|---|---|---|');
out.push(...timing);
out.push('');
out.push('Dashboard stats are computed once per page load over everything it reads (default cap: the newest 2,000 shards plus snapshots).');
out.push('');
out.push('Network and git time are not included: the Action does one shallow fetch (`--depth=1`) and one push per attempt. With `partial-clone: true` it fetches trees only and pulls just the shards it reads.');
out.push('');
out.push('## Guidance');
out.push('');
out.push('- Shards are append-only and uniquely named, so the branch grows linearly. Run the `flakeprint-compact` workflow monthly: it rolls finished months into one snapshot per month. The main win is far fewer files (the GitHub trees API truncates large trees); bytes shrink a lot only for small suites, because gzip already compresses each shard well.');
out.push('- Use `retention-days` to drop old months, and `delete-tests` / `delete-runs` + `squash-history` to remove data completely.');
out.push('- Git keeps history of the data branch; `squash-history` replaces it with a single commit when you need the bytes gone.');
writeFileSync(new URL('../docs/storage.md', import.meta.url), out.join('\n') + '\n');
console.log(out.join('\n'));
