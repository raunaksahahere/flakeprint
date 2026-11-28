import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { basename, join, relative } from 'node:path';
import {
  DETECTOR_VERSION,
  QUARANTINE_FILE,
  analyze,
  applyRenames,
  buildResults,
  buildTestStats,
  caseKey,
  detectRenames,
  encodeShard,
  exportQuarantine,
  ownersFor,
  parseCodeowners,
  parseQuarantine,
  planRetries,
  proposeEntries,
  recommend,
  renderConfigDocs,
  renderPrComment,
  renderQuarantine,
  repoOverview,
  repoReportPdf,
  rerunArgv,
  mergeRetries,
  retryAccounting,
  scanWorkflow,
  shardPath,
  statsRow,
  testHealth,
  toCsv,
  toJUnitXml,
} from '@flakeprint/core';
import type { AttemptShard, FailedCase, Framework, QuarantineEntry, RetryRound } from '@flakeprint/core';
import { UsageError, buildShard, context, err, expand, gitOut, loadConfig, loadHistory, out, readReports, remoteUrl, table, token, withRemote, writeLocalShard } from './common.ts';

type Flags = Record<string, string | boolean | string[] | undefined>;
const str = (f: Flags, k: string) => (typeof f[k] === 'string' ? (f[k] as string) : undefined);
const list = (f: Flags, k: string) => (Array.isArray(f[k]) ? (f[k] as string[]) : typeof f[k] === 'string' ? [f[k] as string] : []);
const DEFAULT_RESULTS = ['**/junit*.xml', '**/TEST-*.xml'];

async function attemptFromReports(f: Flags, positionals: string[]) {
  const files = await expand(positionals.length ? positionals : list(f, 'results').length ? list(f, 'results') : DEFAULT_RESULTS);
  const { reports, warnings } = await readReports(files);
  for (const w of warnings) err(`warning: ${w}`);
  if (!files.length) err('warning: no test reports matched');
  const ctx = context();
  const shard = buildShard(reports, ctx, { files, ...(str(f, 'settings') ? { extra: str(f, 'settings')! } : {}) });
  return { shard, ctx, files };
}

const histOpts = (f: Flags) => ({ ...(str(f, 'history') ? { history: str(f, 'history')! } : {}), ...(str(f, 'remote') ? { remote: str(f, 'remote')! } : {}), branch: str(f, 'branch') ?? 'flakeprint-data', useRemote: !!f.remote || f['from-branch'] === true });

/** flakeprint record [reports…] — store this attempt in local history or push it to the data branch. */
export async function record(f: Flags, positionals: string[]): Promise<number> {
  const { shard, ctx } = await attemptFromReports(f, positionals);
  if (f.push) {
    const url = remoteUrl(str(f, 'remote'));
    if (!token()) err('warning: no FLAKEPRINT_TOKEN/GITHUB_TOKEN; pushing with your git credentials is not supported — set a token');
    const w = await withRemote(url, str(f, 'branch') ?? 'flakeprint-data', (s) => s.writeShard(shardPath(shard.attempt), encodeShard(shard), `flakeprint: record ${ctx.repo}@${shard.attempt.sha.slice(0, 7)} (${ctx.provider})`));
    out(`${w.status === 'written' ? 'recorded' : 'already recorded'} ${w.path} (${ctx.provider})`);
  } else {
    const dir = str(f, 'history') ?? '.flakeprint/history';
    out(`recorded ${join(dir, await writeLocalShard(dir, shard))} (${shard.results.length} tests, ${ctx.provider})`);
  }
  return 0;
}

/** flakeprint analyze [reports…] — classify this attempt against history (nothing is written). */
export async function analyzeCmd(f: Flags, positionals: string[]): Promise<number> {
  const { shard } = await attemptFromReports(f, positionals);
  const history = f['no-history'] ? [] : await loadHistory(histOpts(f));
  const all = [shard, ...history];
  const report = analyze(applyRenames(all, detectRenames(all)), { repo: shard.attempt.repo, sha: shard.attempt.sha });
  if (f.json) out(JSON.stringify(report, null, 2));
  else if (f.markdown || f.preview) out(renderPrComment(report));
  else {
    const c = report.counts;
    out(`${c.tests} tests on ${shard.attempt.sha.slice(0, 7)}: ${c['confirmed-flaky']} confirmed flaky, ${c['suspected-flaky']} suspected flaky, ${c['new-failure']} new failures, ${c.broken} broken, ${c.recovering} recovering, ${c.healthy} healthy`);
    if (report.findings.length) out('\n' + table(['State', 'Test', 'Pattern', 'Fingerprint'], report.findings.map((x) => [x.state, x.name.slice(0, 70), x.pattern, x.fingerprints[0] ?? '-'])));
  }
  return f['fail-on'] === 'regression' && report.counts['new-failure'] + report.counts.broken > 0 ? 1 : 0;
}

/** flakeprint report — per-test statistics over all history. */
export async function report(f: Flags): Promise<number> {
  const raw = await loadHistory(histOpts(f));
  const shards = applyRenames(raw, detectRenames(raw));
  const stats = buildTestStats(shards);
  const rows = stats.map((s) => statsRow(s, testHealth(s)));
  const fmt = str(f, 'format') ?? 'table';
  if (fmt === 'pdf') {
    const file = str(f, 'out') ?? 'flakeprint-report.pdf';
    const repo = context().repo;
    await writeFile(file, repoReportPdf({ repo, overview: repoOverview(shards, stats), stats, health: (s) => testHealth(s), detector: DETECTOR_VERSION }));
    out(`wrote ${file} (${stats.length} tests, ${shards.length} recorded attempts)`);
    return 0;
  }
  if (fmt === 'json') out(JSON.stringify(rows, null, 2));
  else if (fmt === 'csv') process.stdout.write(toCsv(rows));
  else {
    const top = Number(str(f, 'top') ?? 20);
    out(`${stats.length} tests, ${shards.length} recorded attempts`);
    out(table(['Health', 'Flake rate (90% CI)', 'Runs', 'Fails', 'CI min', 'Advice', 'Test'], stats.slice(0, top).map((s) => {
      const h = testHealth(s);
      return [h, s.flakeRate.shown ? `${(s.flakeRate.mean * 100).toFixed(1)}% (${(s.flakeRate.lower * 100).toFixed(1)}–${(s.flakeRate.upper * 100).toFixed(1)})` : 'n/a', s.executions, s.failures, s.impact.ciMinutesLost, recommend(s, h).recommendation, s.name.slice(0, 60)];
    })));
  }
  return 0;
}

/** flakeprint quarantine validate|list|export|add|propose */
export async function quarantine(f: Flags, positionals: string[]): Promise<number> {
  const sub = positionals[0] ?? 'list';
  const file = str(f, 'file') ?? QUARANTINE_FILE;
  const text = await readFile(file, 'utf8').catch(() => '');
  const { config, errors } = parseQuarantine(text);
  if (sub === 'validate') {
    for (const e of errors) err(`error: ${e}`);
    out(errors.length ? `${file}: ${errors.length} problem(s)` : `${file}: ok (${config.entries.length} entries)`);
    return errors.length ? 1 : 0;
  }
  if (sub === 'list') {
    out(table(['Test', 'Owner', 'Expires', 'Fingerprint'], config.entries.map((e) => [e.test, e.owner, e.expires, e.fingerprint ?? '-'])));
    return 0;
  }
  if (sub === 'export') {
    const fmt = (str(f, 'format') ?? 'json') as 'json' | 'pytest' | 'go' | 'jest';
    if (!['json', 'pytest', 'go', 'jest'].includes(fmt)) throw new UsageError('--format must be json, pytest, go or jest');
    process.stdout.write(exportQuarantine(config, fmt));
    return 0;
  }
  if (sub === 'add') {
    const test = positionals[1];
    const need = ['reason', 'owner', 'approver'].filter((k) => !str(f, k));
    if (!test || need.length) throw new UsageError(`usage: flakeprint quarantine add <testId> --reason … --owner … --approver … [--days 14] [--fingerprint fp_…] [--issue URL]`);
    const days = Number(str(f, 'days') ?? 14);
    const e: QuarantineEntry = { test, reason: str(f, 'reason')!, owner: str(f, 'owner')!, approver: str(f, 'approver')!, since: new Date().toISOString().slice(0, 10), expires: new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10), ...(str(f, 'fingerprint') ? { fingerprint: str(f, 'fingerprint')! } : {}), ...(str(f, 'issue') ? { issue: str(f, 'issue')! } : {}) };
    const next = renderQuarantine({ ...config, entries: [...config.entries.filter((x) => x.test !== test), e] });
    const check = parseQuarantine(next);
    if (check.errors.length) {
      for (const x of check.errors) err(`error: ${x}`);
      return 1;
    }
    await mkdir(join(file, '..'), { recursive: true });
    await writeFile(file, next);
    out(`added ${test} until ${e.expires}`);
    return 0;
  }
  if (sub === 'propose') {
    const shards = await loadHistory(histOpts(f));
    const co = ['.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS'].map((p) => (existsSync(p) ? p : '')).find(Boolean);
    const rules = co ? parseCodeowners(await readFile(co, 'utf8')) : [];
    const p = proposeEntries(buildTestStats(shards), config, { owners: (x) => ownersFor(rules, x) });
    if (!p.length) out('no test qualifies (needs a same-commit fail→pass on at least 2 commits)');
    else if (f.write) {
      await mkdir(join(file, '..'), { recursive: true });
      await writeFile(file, renderQuarantine({ ...config, entries: [...config.entries, ...p] }));
      out(`proposed ${p.length} entr${p.length === 1 ? 'y' : 'ies'} in ${file} — set owner and approver, then open a PR`);
    } else process.stdout.write(renderQuarantine({ ...config, entries: p }));
    return 0;
  }
  throw new UsageError(`unknown quarantine command ${sub}`);
}

function run(argv: string[], env: Record<string, string> = {}): Promise<{ code: number; ms: number }> {
  const t0 = Date.now();
  return new Promise((resolve) => {
    const p = spawn(argv[0]!, argv.slice(1), { stdio: 'inherit', env: { ...process.env, ...env } });
    p.on('close', (code) => resolve({ code: code ?? 1, ms: Date.now() - t0 }));
    p.on('error', () => resolve({ code: 127, ms: Date.now() - t0 }));
  });
}

/**
 * flakeprint retry --framework vitest --results 'reports/*.xml' -- <test command>
 * Runs the tests; re-runs only failed tests that the policy allows; writes one merged report that
 * keeps every original failure (as flakyFailure / rerunFailure). Originals are kept under .flakeprint/retry.
 */
export async function retry(f: Flags, positionals: string[]): Promise<number> {
  const cmd = positionals;
  if (!cmd.length) throw new UsageError('usage: flakeprint retry --framework <pytest|vitest|jest|go|playwright|custom> [--rerun "<template>"] --results <glob> -- <test command>');
  const framework = (str(f, 'framework') ?? 'custom') as Framework;
  const { config } = await loadConfig();
  const policy = { ...config.retries, enabled: f['no-retry'] ? false : true };
  if (str(f, 'max-retries')) policy.maxRetriesPerTest = Number(str(f, 'max-retries'));
  if (str(f, 'budget')) policy.budget = Number(str(f, 'budget'));
  const patterns = list(f, 'results').length ? list(f, 'results') : DEFAULT_RESULTS;
  const first = await run(cmd);
  const files = await expand(patterns);
  const { reports } = await readReports(files);
  const merged0 = { cases: reports.flatMap((r) => r.cases), warnings: [] as string[], source: 'merged' };
  const results = buildResults([merged0]);
  const failed: FailedCase[] = merged0.cases
    .map((c, i) => ({ c, r: results[i]! }))
    .filter((x) => x.c.outcome === 'failed' || x.c.outcome === 'error')
    .map((x) => ({ key: caseKey(x.c), case: x.c, ...(x.r.fingerprint ? { fingerprint: x.r.fingerprint } : {}), ...(x.r.failureKind ? { failureKind: x.r.failureKind } : {}), testId: x.r.testId }));
  if (first.code === 0 && !failed.length) {
    out('flakeprint retry: all tests passed, nothing to retry');
    return 0;
  }
  if (!failed.length) {
    err(`flakeprint retry: the test command failed (exit ${first.code}) but no failing test was found in ${patterns.join(', ')} — not retrying`);
    return first.code;
  }
  let history: AttemptShard[] = [];
  try {
    history = await loadHistory(histOpts(f));
  } catch {
    // history is optional
  }
  const plan = planRetries(failed, policy, history.length ? buildTestStats(history) : []);
  for (const s of plan.skip) err(`not retried: ${s.key} — ${s.reason}`);
  const rounds: RetryRound[] = [];
  let pending = plan.retry;
  let budget = policy.budget;
  const workDir = '.flakeprint/retry';
  await mkdir(workDir, { recursive: true });
  for (let round = 1; round <= policy.maxRetriesPerTest && pending.length && budget > 0; round++) {
    const batch = pending.slice(0, budget);
    budget -= batch.length;
    await new Promise((r) => setTimeout(r, policy.backoffMs * 2 ** (round - 1)));
    const rep = join(workDir, `round-${round}.xml`);
    const { argv, env } = rerunArgv(framework, batch.map((b) => b.case), rep, str(f, 'rerun'));
    err(`flakeprint retry: round ${round}, re-running ${batch.length} test(s)`);
    const r = await run(argv, env);
    if (!existsSync(rep)) {
      err(`round ${round}: no report at ${rep} (exit ${r.code}); stopping retries`);
      break;
    }
    const parsed = await readReports([rep]);
    rounds.push({ report: parsed.reports[0]!, durationMs: r.ms });
    const passed = new Set(parsed.reports[0]!.cases.filter((c) => c.outcome === 'passed').map(caseKey));
    pending = batch.filter((b) => !passed.has(b.key));
  }
  const merged = mergeRetries(merged0, rounds);
  // Keep the original reports, then write one merged report the Action/CLI will read.
  const orig = join(workDir, 'original');
  await mkdir(orig, { recursive: true });
  for (const file of files) await rename(file, join(orig, relative(process.cwd(), file).replace(/[\\/]/g, '__'))).catch(() => copyFile(file, join(orig, basename(file))));
  const outFile = str(f, 'out') ?? (files[0] ? files[0] : 'reports/junit-flakeprint.xml');
  await mkdir(join(outFile, '..'), { recursive: true });
  await writeFile(outFile, toJUnitXml(merged.report));
  const acc = retryAccounting(plan, merged, rounds, config.cost.perMinuteUsd);
  await writeFile(join(workDir, 'summary.json'), JSON.stringify({ ...acc, recoveredTests: merged.recovered, stillFailingTests: merged.stillFailing, skipped: plan.skip }, null, 2));
  out(`flakeprint retry: ${acc.recovered} recovered (kept as flaky evidence), ${acc.stillFailing} still failing, ${plan.skip.length} not retried; retry time ${(acc.retryMs / 1000).toFixed(1)} s ≈ ${acc.ciMinutes} CI min ≈ $${acc.estimatedCostUsd}`);
  out(`merged report: ${outFile} (original failures kept as <flakyFailure>); originals in ${orig}`);
  const remaining = merged.report.cases.some((c) => c.outcome === 'failed' || c.outcome === 'error');
  if (!remaining) out('All failures recovered on retry. The original failures are recorded and will show as suspected flaky — nothing is hidden.');
  return remaining ? first.code || 1 : 0;
}

/** flakeprint doctor — health check of the local setup. */
export async function doctor(f: Flags): Promise<number> {
  const checks: Array<[string, 'ok' | 'warn' | 'fail', string]> = [];
  const major = Number(process.versions.node.split('.')[0]);
  checks.push(['Node.js', major >= 22 ? 'ok' : 'fail', process.versions.node]);
  const gitV = gitOut(['--version']);
  checks.push(['git', gitV ? 'ok' : 'fail', gitV ?? 'not found']);
  const ctx = context();
  checks.push(['CI provider', 'ok', `${ctx.provider} (${ctx.repo || 'unknown repo'} @ ${ctx.sha.slice(0, 7)})`]);
  const files = await expand(list(f, 'results').length ? list(f, 'results') : DEFAULT_RESULTS);
  checks.push(['Test reports', files.length ? 'ok' : 'warn', files.length ? `${files.length} found (${files.slice(0, 3).map((x) => relative(process.cwd(), x)).join(', ')})` : 'none matched; run your tests with a JUnit/CTRF reporter first']);
  const cfg = await loadConfig();
  checks.push(['.flakeprint.yml', cfg.errors.length ? 'fail' : 'ok', cfg.found ? (cfg.errors.join('; ') || 'valid') : 'not present (defaults apply)']);
  if (existsSync(QUARANTINE_FILE)) {
    const q = parseQuarantine(await readFile(QUARANTINE_FILE, 'utf8'));
    checks.push(['Quarantine file', q.errors.length ? 'fail' : 'ok', q.errors.join('; ') || `${q.config.entries.length} entries`]);
  }
  const wfDir = '.github/workflows';
  if (existsSync(wfDir)) {
    const wfs = await expand([`${wfDir}/*.yml`, `${wfDir}/*.yaml`]);
    const scans = await Promise.all(wfs.map(async (w) => scanWorkflow(relative(process.cwd(), w), await readFile(w, 'utf8'))));
    const using = scans.filter((s) => s.usesFlakeprint);
    checks.push(['Workflow uses Flakeprint', using.length ? 'ok' : 'warn', using.map((s) => s.path).join(', ') || 'no workflow uses the action yet; see `flakeprint init`']);
    for (const s of scans) for (const p of s.problems) checks.push([`  ${s.path}`, 'warn', p]);
  }
  if (!f.offline) {
    const url = (() => {
      try {
        return remoteUrl(str(f, 'remote'));
      } catch {
        return undefined;
      }
    })();
    if (url) {
      const ls = spawnSync('git', ['ls-remote', '--heads', url, str(f, 'branch') ?? 'flakeprint-data'], { encoding: 'utf8', timeout: 15000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
      checks.push(['Data branch', ls.status === 0 && ls.stdout.trim() ? 'ok' : ls.status === 0 ? 'warn' : 'warn', ls.status === 0 ? (ls.stdout.trim() ? 'flakeprint-data exists' : 'not created yet (first recorded run creates it)') : 'remote not reachable']);
    }
  }
  out(table(['Check', 'Result', 'Details'], checks.map((c) => [c[0], c[1], c[2]])));
  return checks.some((c) => c[1] === 'fail') ? 1 : 0;
}

/** flakeprint init — print the workflow step for this repository. */
export async function init(): Promise<number> {
  const { suggestStep } = await import('@flakeprint/core');
  const wfs = existsSync('.github/workflows') ? await expand(['.github/workflows/*.yml', '.github/workflows/*.yaml']) : [];
  const scans = await Promise.all(wfs.map(async (w) => scanWorkflow(relative(process.cwd(), w), await readFile(w, 'utf8'))));
  const job = scans.flatMap((s) => s.jobs.filter((j) => j.testStep))[0];
  out(job ? `# For job "${job.id}" (${job.framework ?? 'tests'})` : '# Add after the step that runs your tests');
  out(suggestStep(job));
  return 0;
}

/** flakeprint uninstall --yes — delete the data branch on the remote. */
export async function uninstall(f: Flags): Promise<number> {
  const branch = str(f, 'branch') ?? 'flakeprint-data';
  const url = remoteUrl(str(f, 'remote'));
  if (!f.yes) {
    out(`This deletes the "${branch}" branch (all Flakeprint history) from ${url}.\nRe-run with --yes to confirm. Also remove the Flakeprint step from your workflows and .flakeprint/ from the repo.`);
    return 1;
  }
  const r = spawnSync('git', ['push', url, '--delete', branch], { stdio: 'inherit' });
  return r.status ?? 1;
}

export async function configCmd(f: Flags): Promise<number> {
  if (f.docs) {
    out(renderConfigDocs());
    return 0;
  }
  const c = await loadConfig();
  for (const e of c.errors) err(`error: ${e}`);
  out(JSON.stringify(c.config, null, 2));
  return c.errors.length ? 1 : 0;
}
