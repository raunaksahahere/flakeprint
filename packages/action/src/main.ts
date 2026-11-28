import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import * as core from '@actions/core';
import * as glob from '@actions/glob';
import {
  DETECTOR_VERSION,
  analyze,
  applyRenames,
  buildResults,
  detectRenames,
  renderPrComment,
  statusDecision,
  countResults,
  encodeShard,
  jobKey,
  parseJUnitXml,
  settingsKey,
  shardPath,
} from '@flakeprint/core';
import type { AnalysisReport, AttemptRecord, AttemptShard, ParsedReport, QuarantineEvaluation, QuarantineMode, StatusPolicy } from '@flakeprint/core';
import { buildSettings, parseTestOutcome, readContext, readEnv, resolveJobUrl, runLinks } from './context.ts';
import { createHash } from 'node:crypto';
import { HistoryStore, ReadOnlyError } from './history.ts';
import { renderSummary } from './summary.ts';
import { Api } from './api.ts';
import { setCommitStatus, upsertStickyComment } from './pr.ts';
import { applyQuarantine, loadQuarantine, quarantineSummary } from './quarantine.ts';
import { proposeQuarantine } from './propose.ts';

const MAX_REPORT_BYTES = 50 * 1024 * 1024;

function intInput(name: string, def: number): number {
  const v = core.getInput(name).trim();
  if (!v) return def;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) throw new Error(`input "${name}" must be a non-negative integer, got "${v}"`);
  return n;
}

function boolInput(name: string, def: boolean): boolean {
  const v = core.getInput(name).trim().toLowerCase();
  if (!v) return def;
  if (['true', 'yes', '1', 'on'].includes(v)) return true;
  if (['false', 'no', '0', 'off'].includes(v)) return false;
  throw new Error(`input "${name}" must be true or false, got "${v}"`);
}

export async function run(): Promise<void> {
  const warnings: string[] = [];
  const warn = (m: string) => {
    warnings.push(m);
    core.warning(m);
  };

  const mode = (core.getInput('mode') || 'both').trim();
  if (mode === 'compact') return runCompact();
  if (mode === 'quarantine-propose') return runPropose();
  if (!['record', 'analyze', 'both'].includes(mode)) throw new Error(`input "mode" must be record, analyze, both or compact, got "${mode}"`);
  const token = core.getInput('token');
  if (token) core.setSecret(token);
  const dataBranch = core.getInput('data-branch') || 'flakeprint-data';
  const dryRun = boolInput('dry-run', false);
  const failOnTestFailure = boolInput('fail-on-test-failure', true);
  const failOnError = boolInput('fail-on-error', false);
  const testOutcome = parseTestOutcome(core.getInput('test-outcome'));
  const historyLimit = intInput('history-limit', 200);
  const maxPushAttempts = Math.max(1, intInput('max-push-attempts', 6));
  const classify = {
    brokenMinRuns: Math.max(1, intInput('broken-min-runs', 2)),
    recoveryRuns: Math.max(1, intInput('recovery-runs', 5)),
  };

  const ctx = readContext();
  const settings = buildSettings(ctx, core.getInput('matrix'), core.getInput('settings'));

  // 1. Read reports.
  const patterns = (core.getInput('results') || '**/junit*.xml\n**/TEST-*.xml').trim();
  const globber = await glob.create(patterns, { followSymbolicLinks: false, implicitDescendants: false });
  const files = (await globber.glob()).sort();
  const reports: ParsedReport[] = [];
  const reportFiles: string[] = [];
  for (const file of files) {
    const rel = relative(ctx.workspace, file).replace(/\\/g, '/');
    try {
      const buf = await readFile(file);
      if (buf.length > MAX_REPORT_BYTES) {
        warn(`${rel} skipped: larger than ${MAX_REPORT_BYTES / 1024 / 1024} MB`);
        continue;
      }
      const parsed = parseJUnitXml(buf.toString('utf8'), rel);
      for (const w of parsed.warnings) warn(`${rel}: ${w}`);
      reports.push(parsed);
      reportFiles.push(rel);
    } catch (e) {
      warn(`${rel} skipped: ${(e as Error).message}`);
    }
  }
  if (!reportFiles.length) warn(`No JUnit XML reports matched "${patterns.replace(/\n/g, ', ')}". The attempt is recorded with zero tests so missing results stay visible.`);

  const results = buildResults(reports, { workspace: ctx.workspace });
  const jobUrl = await resolveJobUrl(ctx, token, (m) => core.info(m));
  const links: AttemptRecord['links'] = { ...runLinks(ctx), ...(jobUrl ? { job: jobUrl } : {}) };
  const attempt: AttemptRecord = {
    schema: 'flakeprint.attempt/v1',
    detectorVersion: DETECTOR_VERSION,
    repo: ctx.repo,
    sha: ctx.sha,
    ref: ctx.ref,
    event: ctx.event,
    runId: ctx.runId,
    runAttempt: ctx.runAttempt,
    workflow: ctx.workflowFile,
    job: ctx.job,
    jobKey: jobKey(settings),
    settings,
    settingsKey: settingsKey(settings),
    links,
    testOutcome,
    recordedAt: new Date().toISOString(),
    counts: countResults(results),
    reports: reportFiles,
    env: readEnv(ctx, (bufs) => {
      const h = createHash('sha256');
      for (const b of bufs) h.update(b);
      return 'd_' + h.digest('hex').slice(0, 10);
    }),
  };
  if (ctx.prNumber !== undefined) attempt.prNumber = ctx.prNumber;
  if (ctx.runNumber !== undefined) attempt.runNumber = ctx.runNumber;
  // Quarantine: evaluated on this attempt's own results and recorded with it (audit trail).
  let qEval: QuarantineEvaluation | undefined;
  let suppressed = false;
  const qOverride = choice<QuarantineMode | 'auto'>('quarantine', ['auto', 'off', 'report', 'enforce'] as const, 'auto');
  if (qOverride !== 'off') {
    const q = await loadQuarantine(ctx.workspace, core.getInput('quarantine-file')).catch((e: Error) => {
      warn(`quarantine file unreadable: ${e.message}`);
      return undefined;
    });
    if (q) {
      qEval = applyQuarantine(q, results, attempt.env?.branch ?? '', qOverride, warn);
      const failing = results.filter((r) => r.outcome === 'failed' || r.outcome === 'error').length;
      suppressed = qEval.mode === 'enforce' && testOutcome === 'failure' && failing > 0 && qEval.uncovered.length === 0 && qEval.covered.length === failing;
      attempt.quarantine = { mode: qEval.mode, covered: qEval.covered.map((c) => c.testId), fingerprintChanged: qEval.fingerprintChanged.map((f) => f.testId), originalOutcome: testOutcome, suppressed };
    }
  }
  core.setOutput('original-outcome', testOutcome);
  core.setOutput('quarantined-failures', String(qEval?.covered.length ?? 0));
  core.setOutput('effective-outcome', suppressed ? 'success' : testOutcome);

  const shard: AttemptShard = { attempt, results };
  const path = shardPath(attempt);
  core.info(`Parsed ${results.length} test results from ${reportFiles.length} report(s); settings key ${attempt.settingsKey}`);

  // 2. History: fetch, write (unless read-only), read.
  const readOnlyReason = dryRun ? 'dry-run' : ctx.isForkPr ? 'pull request from a fork (no write token)' : mode === 'analyze' ? 'mode=analyze' : !token ? 'no token' : undefined;
  let writeStatus = readOnlyReason ? `not written: ${readOnlyReason}` : 'pending';
  const remoteUrl = process.env.FLAKEPRINT_REMOTE_URL || `${ctx.serverUrl}/${ctx.repo}.git`;
  const dir = await mkdtemp(join(ctx.temp, 'flakeprint-'));
  const store = new HistoryStore({ dir, remoteUrl, branch: dataBranch, ...(token ? { token } : {}), log: (m) => core.info(m), partialClone: boolInput('partial-clone', false) });
  let shards: AttemptShard[] = [shard];
  let report: AnalysisReport | undefined;
  try {
    let historyOk = true;
    try {
      await store.init();
    } catch (e) {
      historyOk = false;
      warn(`Could not read history from "${dataBranch}": ${(e as Error).message}. Analysing this attempt only.`);
    }

    if (historyOk && mode !== 'analyze' && !readOnlyReason) {
      try {
        const w = await store.writeShard(path, encodeShard(shard), `flakeprint: record ${ctx.repo}@${ctx.sha.slice(0, 7)} run ${ctx.runId} attempt ${ctx.runAttempt} (${attempt.jobKey})`, maxPushAttempts);
        writeStatus = w.status === 'written' ? `written in ${w.attempts} push attempt(s)` : 'already recorded (duplicate skipped)';
        core.info(`History: ${path} ${writeStatus}`);
      } catch (e) {
        writeStatus = `not written: ${(e as Error).message}`;
        if (e instanceof ReadOnlyError) warn(`Token cannot write "${dataBranch}" (needs contents: write). Running read-only. ${(e as Error).message}`);
        else if (failOnError) throw e;
        else warn(`Recording failed, results not saved: ${(e as Error).message}`);
      }
    } else if (mode === 'record' || readOnlyReason) {
      core.info(`History write skipped (${readOnlyReason ?? mode}).`);
    }

    if (mode !== 'record') {
      if (historyOk) {
        const loaded = await store.loadShards(ctx.sha, historyLimit);
        for (const s of loaded.skipped) warn(`unreadable shard ignored: ${s}`);
        // The in-memory shard first: dedupe keeps it if the same attempt was also loaded.
        shards = [shard, ...loaded.shards];
      }
      // History follows renamed or moved tests (heuristic, only affects context from older commits).
      if (boolInput('follow-renames', true)) {
        const renames = detectRenames(shards);
        if (renames.length) core.info(`Following ${renames.length} renamed/moved test(s): ${renames.slice(0, 5).map((r) => `${r.from} → ${r.to}`).join('; ')}`);
        shards = applyRenames(shards, renames);
      }
      report = analyze(shards, { repo: ctx.repo, sha: ctx.sha }, classify);
    }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }

  // 3. Outputs, summary, annotations.
  const reportPath = core.getInput('report-path') || join(ctx.temp, 'flakeprint-report.json');
  await writeFile(reportPath, JSON.stringify({ attempt, shardPath: path, writeStatus, report: report ?? null }, null, 2));
  core.setOutput('report-path', reportPath);
  core.setOutput('shard-path', path);
  core.setOutput('write-status', writeStatus);
  core.setOutput('settings-key', attempt.settingsKey);
  core.setOutput('tests', String(results.length));
  if (report) {
    core.setOutput('confirmed-flaky', String(report.counts['confirmed-flaky']));
    core.setOutput('suspected-flaky', String(report.counts['suspected-flaky']));
    core.setOutput('new-failures', String(report.counts['new-failure']));
    core.setOutput('broken', String(report.counts.broken));
    for (const f of report.findings.filter((x) => x.state === 'confirmed-flaky').slice(0, 10)) {
      core.warning(`${f.name}: ${f.explanation}`, { title: `Flakeprint: confirmed flaky (${f.pattern})`, ...(f.file ? { file: f.file } : {}) });
    }
  }
  // 3b. Pull-request comment (sticky, edited in place), preview file and commit status.
  await prIntegration({ ctx, token, report, warn, extra: qEval && (qEval.covered.length || qEval.fingerprintChanged.length || qEval.expired.length) ? [quarantineSummary(qEval, suppressed)] : [] });

  const summary = renderSummary({ ...(report ? { report } : {}), attempt, shardPath: path, writeStatus, dataBranch, reportFiles, warnings }) + (qEval ? '\n' + quarantineSummary(qEval, suppressed) : '');
  if (process.env.GITHUB_STEP_SUMMARY) await core.summary.addRaw(summary).write();
  else core.info(summary);

  // 4. Keep the real test exit status. Flakeprint never turns a failed test step green.
  if (suppressed) {
    core.notice(`The test step failed, but all ${qEval!.covered.length} failure(s) are quarantined (mode enforce). Original outcome: failure (recorded).`, { title: 'Flakeprint: quarantined failures only' });
  } else if (testOutcome === 'failure' && failOnTestFailure) {
    core.setFailed(`The test step failed (test-outcome=failure). Flakeprint keeps that result; see the job summary for which failures are flaky.`);
  }
}

function listInput(name: string): string[] {
  return core.getInput(name).split(/[\n,]/).map((x) => x.trim()).filter(Boolean);
}

/** `mode: quarantine-propose` — open a PR that adds repeat-flaky tests to the quarantine file. */
async function runPropose(): Promise<void> {
  const token = core.getInput('token');
  if (token) core.setSecret(token);
  const ctx = readContext();
  const dir = await mkdtemp(join(ctx.temp, 'flakeprint-'));
  const store = new HistoryStore({ dir, remoteUrl: process.env.FLAKEPRINT_REMOTE_URL || `${ctx.serverUrl}/${ctx.repo}.git`, branch: core.getInput('data-branch') || 'flakeprint-data', ...(token ? { token } : {}), log: (m) => core.info(m) });
  try {
    await store.init();
    const { shards, snapshots } = await store.loadAll();
    const raw = [...shards.values(), ...[...snapshots.values()].flat()];
    const all = applyRenames(raw, detectRenames(raw));
    const r = await proposeQuarantine({
      api: new Api({ apiUrl: ctx.apiUrl, token }),
      repo: ctx.repo,
      workspace: ctx.workspace,
      shards: all,
      file: core.getInput('quarantine-file'),
      minFlipCommits: Math.max(2, intInput('quarantine-min-flips', 2)),
      days: Math.max(1, intInput('quarantine-days', 14)),
      dryRun: boolInput('dry-run', false),
      log: (m) => core.info(m),
    });
    core.setOutput('quarantine-proposed', String(r.proposed.length));
    if (r.pr) core.setOutput('quarantine-pr', r.pr.url);
    const line = r.proposed.length ? `Proposed ${r.proposed.length} quarantine entr${r.proposed.length === 1 ? 'y' : 'ies'}${r.pr ? ` in ${r.pr.url} (${r.pr.action})` : ' (dry run)'}.` : 'No test qualifies for quarantine (needs repeated same-commit flips).';
    core.info(line);
    if (process.env.GITHUB_STEP_SUMMARY) await core.summary.addRaw(`## Flakeprint quarantine proposal\n\n${line}\n\n${r.proposed.map((e) => `- \`${e.test}\` — ${e.reason}`).join('\n')}\n`).write();
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** `mode: compact` — roll old shards into monthly snapshots, expire past retention, delete data. */
async function runCompact(): Promise<void> {
  const token = core.getInput('token');
  if (token) core.setSecret(token);
  const ctx = readContext();
  const dataBranch = core.getInput('data-branch') || 'flakeprint-data';
  const retention = core.getInput('retention-days').trim();
  const dir = await mkdtemp(join(ctx.temp, 'flakeprint-'));
  const store = new HistoryStore({ dir, remoteUrl: process.env.FLAKEPRINT_REMOTE_URL || `${ctx.serverUrl}/${ctx.repo}.git`, branch: dataBranch, ...(token ? { token } : {}), log: (m) => core.info(m) });
  try {
    await store.init();
    const r = await store.compact({
      graceDays: intInput('compact-grace-days', 3),
      ...(retention ? { retentionDays: intInput('retention-days', 0) } : {}),
      deletion: { tests: listInput('delete-tests'), runs: listInput('delete-runs'), shas: listInput('delete-shas') },
      maxAttempts: Math.max(1, intInput('max-push-attempts', 6)),
    });
    let squashed = '';
    if (boolInput('squash-history', false) && (r.removedResults || r.removedAttempts || r.expired.length)) squashed = await store.squashHistory();
    const line = `Compacted ${r.compactedShards} shard(s) into ${r.snapshots.length} snapshot(s); expired ${r.expired.length}; removed ${r.removedAttempts} attempt(s) and ${r.removedResults} result(s)${squashed ? `; branch history squashed to ${squashed.slice(0, 7)}` : ''}.`;
    core.info(line);
    core.setOutput('write-status', r.commit ? `compacted in ${r.pushAttempts} push attempt(s)` : 'nothing to compact');
    if (process.env.GITHUB_STEP_SUMMARY) await core.summary.addRaw(`## Flakeprint compaction\n\n${line}\n`).write();
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

function choice<T extends string>(name: string, allowed: readonly T[], def: T): T {
  const v = (core.getInput(name).trim().toLowerCase() || def) as T;
  if (!allowed.includes(v)) throw new Error(`input "${name}" must be one of ${allowed.join(', ')}, got "${v}"`);
  return v;
}

async function prIntegration(o: { ctx: ReturnType<typeof readContext>; token: string; report: AnalysisReport | undefined; warn: (m: string) => void; extra?: string[] }) {
  const { ctx, token, report, warn } = o;
  const commentMode = choice('pr-comment', ['auto', 'always', 'off'] as const, 'auto');
  const policy = choice<StatusPolicy>('status-check', ['off', 'warn', 'block'] as const, 'off');
  const previewPath = core.getInput('comment-preview').trim();
  const body = report ? renderPrComment(report, { extraSections: o.extra ?? [] }) : undefined;
  if (body && previewPath) {
    await writeFile(previewPath, body);
    core.setOutput('comment-preview', previewPath);
    core.info(`PR comment preview written to ${previewPath}`);
  }
  const api = token ? new Api({ apiUrl: ctx.apiUrl, token }) : undefined;
  if (api && body && ctx.prNumber !== undefined && commentMode !== 'off' && !ctx.isForkPr && !boolInput('dry-run', false)) {
    // `auto` posts only when there is something to say, or when a comment already exists to update.
    {
      try {
        const r = await upsertStickyComment(api, ctx.repo, ctx.prNumber, body, commentMode === 'auto' && report!.findings.length === 0);
        core.info(`PR comment ${r.action}${r.id ? ` (#${r.id})` : ''}`);
      } catch (e) {
        warn(`Could not write the PR comment (grant "pull-requests: write" to enable it): ${(e as Error).message}`);
      }
    }
  }
  const decision = statusDecision(report, policy);
  if (api && decision && !boolInput('dry-run', false)) {
    try {
      await setCommitStatus(api, ctx.repo, ctx.headSha ?? ctx.sha, decision, `${ctx.serverUrl}/${ctx.repo}/actions/runs/${ctx.runId}/attempts/${ctx.runAttempt}`);
      core.info(`Commit status flakeprint=${decision.state}: ${decision.description}`);
    } catch (e) {
      warn(`Could not set the commit status (grant "statuses: write" to enable it): ${(e as Error).message}`);
    }
  }
}

run().catch((e: unknown) => {
  const err = e as Error;
  if (boolInput('fail-on-error', false)) core.setFailed(`Flakeprint error: ${err.message}`);
  else core.warning(`Flakeprint could not complete: ${err.message}. The job result is unchanged.`);
  // Even on our own error, preserve a failing test outcome.
  if (parseTestOutcome(core.getInput('test-outcome')) === 'failure' && boolInput('fail-on-test-failure', true)) {
    core.setFailed('The test step failed (test-outcome=failure).');
  }
});
