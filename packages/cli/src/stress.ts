import { spawn } from 'node:child_process';
import { cp, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { analyze, buildResults, countResults, isFailure, jobKey, settingsKey } from '@flakeprint/core';
import type { AnalysisReport, AttemptShard, TestSettings } from '@flakeprint/core';
import { context, expand, readReports } from './common.ts';

export interface StressEnv {
  /** Label used in the settings key, e.g. `image=node:22-alpine TZ=UTC cpus=1`. */
  label: string;
  image?: string;
  env: Record<string, string>;
  cpus?: string;
  memory?: string;
}

export interface StressOptions {
  command: string;
  runs: number;
  envs: StressEnv[];
  results: string[];
  runtime: 'docker' | 'local';
  parallel: number;
  cwd: string;
  /** Called with progress lines. */
  log: (m: string) => void;
}

export interface StressRun {
  env: StressEnv;
  index: number;
  exitCode: number;
  ms: number;
  shard: AttemptShard;
}

/** Cartesian product of images × env assignments × cpu limits. */
export function stressMatrix(o: { images: string[]; envs: string[]; cpus: string[]; memory?: string }): StressEnv[] {
  // --env TZ=UTC --env TZ=Asia/Kolkata --env LANG=C → TZ ∈ {UTC, Asia/Kolkata} × LANG ∈ {C}
  const byKey = new Map<string, string[]>();
  for (const e of o.envs) {
    const i = e.indexOf('=');
    if (i <= 0) throw new Error(`--env must be KEY=VALUE, got ${e}`);
    const k = e.slice(0, i);
    byKey.set(k, [...(byKey.get(k) ?? []), e.slice(i + 1)]);
  }
  let envSets: Array<Record<string, string>> = [{}];
  for (const [k, vals] of byKey) envSets = envSets.flatMap((s) => vals.map((v) => ({ ...s, [k]: v })));
  const images = o.images.length ? o.images : [undefined];
  const cpus = o.cpus.length ? o.cpus : [undefined];
  const out: StressEnv[] = [];
  for (const image of images)
    for (const env of envSets)
      for (const c of cpus) {
        const label = [image ? `image=${image}` : '', ...Object.entries(env).map(([k, v]) => `${k}=${v}`), c ? `cpus=${c}` : '', o.memory ? `memory=${o.memory}` : ''].filter(Boolean).join(' ') || 'default';
        out.push({ label, env, ...(image ? { image } : {}), ...(c ? { cpus: c } : {}), ...(o.memory ? { memory: o.memory } : {}) });
      }
  return out;
}

function exec(argv: string[], cwd: string, env: Record<string, string>, log: (m: string) => void): Promise<{ code: number; ms: number }> {
  const t0 = Date.now();
  return new Promise((resolve) => {
    const p = spawn(argv[0]!, argv.slice(1), { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let tail = '';
    const keep = (d: Buffer) => (tail = (tail + d.toString()).slice(-2000));
    p.stdout.on('data', keep);
    p.stderr.on('data', keep);
    p.on('error', (e) => {
      log(`  ${argv[0]} failed to start: ${e.message}`);
      resolve({ code: 127, ms: Date.now() - t0 });
    });
    p.on('close', (code) => resolve({ code: code ?? 1, ms: Date.now() - t0 }));
  });
}

/**
 * Run the test command `runs` times in every environment. Each run gets its own copy of the
 * workspace (so runs never share state), and in `docker` mode its own container with the given
 * image, environment variables and CPU/memory limits. Every run becomes an attempt on the same
 * commit; the settings key includes the environment, so the normal detector applies:
 *  - fail and pass in the same environment  → confirmed flaky
 *  - always fails in one environment, passes in another → environment-dependent (other settings)
 */
export async function stress(o: StressOptions): Promise<{ runs: StressRun[]; report: AnalysisReport; byEnv: Map<string, Map<string, { pass: number; fail: number }>> }> {
  const ctx = context(o.cwd);
  const sessionRunId = String(Date.now());
  const jobs: Array<{ env: StressEnv; index: number }> = [];
  for (const env of o.envs) for (let i = 1; i <= o.runs; i++) jobs.push({ env, index: i });
  const runs: StressRun[] = [];
  const queue = [...jobs];
  const worker = async () => {
    for (let j = queue.shift(); j; j = queue.shift()) {
      // realpath: on macOS the temp dir is behind a symlink (/var → /private/var) and reporters write
      // the resolved path, which would otherwise make the test ID differ on every run.
      const dir = await realpath(await mkdtemp(join(tmpdir(), 'flakeprint-stress-')));
      try {
        await cp(o.cwd, dir, { recursive: true, filter: (src) => !/[\\/](\.git|\.flakeprint)([\\/]|$)/.test(relative(o.cwd, src) ? '/' + relative(o.cwd, src) : '') });
        const runEnv = { ...j.env.env, FLAKEPRINT_STRESS_RUN: String(j.index), FLAKEPRINT_STRESS_ENV: j.env.label };
        let argv: string[];
        if (o.runtime === 'docker') {
          if (!j.env.image) throw new Error('docker runtime needs --image');
          // Run as the host user so files in the per-run copy stay removable; HOME for npm & co.
          const user = typeof process.getuid === 'function' ? ['--user', `${process.getuid()}:${process.getgid!()}`, '-e', 'HOME=/tmp'] : [];
          argv = ['docker', 'run', '--rm', '--network', 'bridge', ...user, '-v', `${dir}:/work`, '-w', '/work', ...Object.entries(runEnv).flatMap(([k, v]) => ['-e', `${k}=${v}`]), ...(j.env.cpus ? ['--cpus', j.env.cpus] : []), ...(j.env.memory ? ['--memory', j.env.memory] : []), j.env.image, 'sh', '-c', o.command];
        } else argv = ['sh', '-c', o.command];
        const r = await exec(argv, dir, o.runtime === 'local' ? runEnv : {}, o.log);
        const files = await expand(o.results, dir);
        const { reports } = await readReports(files, dir);
        // Inside the container the workspace is /work; strip that so IDs match across environments.
        const results = buildResults(reports, { workspace: o.runtime === 'docker' ? '/work' : dir });
        const settings: TestSettings = { workflow: 'flakeprint-stress', job: 'stress', os: o.runtime === 'docker' ? 'Linux' : ctx.os, arch: ctx.arch, extra: j.env.label };
        const counts = countResults(results);
        const link = `local://stress/${sessionRunId}/${encodeURIComponent(j.env.label)}/${j.index}`;
        runs.push({
          env: j.env,
          index: j.index,
          exitCode: r.code,
          ms: r.ms,
          shard: {
            attempt: {
              schema: 'flakeprint.attempt/v1', detectorVersion: 'flakeprint-stress', repo: ctx.repo, sha: /^[0-9a-f]{7,64}$/.test(ctx.sha) ? ctx.sha : '0'.repeat(40), ref: ctx.ref, event: 'stress',
              runId: sessionRunId, runAttempt: j.index, workflow: settings.workflow, job: settings.job, jobKey: jobKey(settings), settings, settingsKey: settingsKey(settings),
              links: { run: link, attempt: link }, testOutcome: r.code === 0 ? 'success' : 'failure', recordedAt: new Date().toISOString(), counts, reports: files.map((f) => relative(dir, f)),
              env: { branch: ctx.ref.replace(/^refs\/heads\//, ''), ...(j.env.image ? { runnerImage: j.env.image } : {}), toolVersions: { stress: j.env.label } },
            },
            results,
          },
        });
        o.log(`  [${j.env.label}] run ${j.index}: exit ${r.code}, ${counts.passed}/${counts.total} passed (${(r.ms / 1000).toFixed(1)} s)`);
      } finally {
        await rm(dir, { recursive: true, force: true }).catch((e: Error) => o.log(`  cleanup of ${dir} failed: ${e.message}`));
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, o.parallel) }, worker));
  runs.sort((a, b) => a.env.label.localeCompare(b.env.label) || a.index - b.index);
  const report = analyze(runs.map((r) => r.shard), { repo: ctx.repo, sha: runs[0]?.shard.attempt.sha ?? ctx.sha }, { brokenMinRuns: Math.max(2, o.runs) });
  const byEnv = new Map<string, Map<string, { pass: number; fail: number }>>();
  for (const r of runs)
    for (const t of r.shard.results) {
      if (t.outcome === 'skipped') continue;
      // Group by class + name: some reporters (e.g. Node 22's JUnit) omit the file attribute, so the
      // file part of the ID can differ between images even for the same test.
      const key = `${t.classname}::${t.name}`;
      const m = byEnv.get(key) ?? new Map<string, { pass: number; fail: number }>();
      const c = m.get(r.env.label) ?? { pass: 0, fail: 0 };
      if (isFailure(t.outcome)) c.fail++;
      else c.pass++;
      m.set(r.env.label, c);
      byEnv.set(key, m);
    }
  return { runs, report, byEnv };
}

/** Tests whose outcome depends on the environment: always fail in one, always pass in another. */
export function environmentDependent(byEnv: Map<string, Map<string, { pass: number; fail: number }>>): Array<{ testId: string; failsIn: string[]; passesIn: string[] }> {
  const out: Array<{ testId: string; failsIn: string[]; passesIn: string[] }> = [];
  for (const [testId, m] of byEnv) {
    const failsIn = [...m].filter(([, c]) => c.fail > 0 && c.pass === 0).map(([k]) => k);
    const passesIn = [...m].filter(([, c]) => c.pass > 0 && c.fail === 0).map(([k]) => k);
    if (failsIn.length && passesIn.length) out.push({ testId, failsIn, passesIn });
  }
  return out;
}
