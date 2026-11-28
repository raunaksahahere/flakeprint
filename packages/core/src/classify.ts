import { hammingDistance } from './fingerprint.ts';
import { DETECTOR_VERSION, isFailure } from './record.ts';
import type {
  AnalysisReport,
  AttemptRecord,
  AttemptShard,
  ClassifyOptions,
  Evidence,
  Finding,
  FingerprintCluster,
  TestResult,
  TestState,
} from './types.ts';
import { DEFAULT_CLASSIFY_OPTIONS } from './types.ts';

const STATE_ORDER: Record<Finding['state'], number> = {
  'confirmed-flaky': 0,
  'suspected-flaky': 1,
  'new-failure': 2,
  broken: 3,
  recovering: 4,
};

function attemptKey(a: AttemptRecord): string {
  return `${a.runId}|${a.runAttempt}|${a.jobKey}`;
}

/** Chronological order: run id (monotonic per repo), then attempt, then record time. */
export function compareAttempts(a: AttemptRecord, b: AttemptRecord): number {
  const ra = BigInt(a.runId);
  const rb = BigInt(b.runId);
  if (ra !== rb) return ra < rb ? -1 : 1;
  if (a.runAttempt !== b.runAttempt) return a.runAttempt - b.runAttempt;
  return a.recordedAt.localeCompare(b.recordedAt);
}

/** Drop duplicate shards (same run, attempt and job) — recording twice must not change results. */
export function dedupeShards(shards: AttemptShard[]): AttemptShard[] {
  const seen = new Set<string>();
  const out: AttemptShard[] = [];
  for (const s of shards) {
    const k = attemptKey(s.attempt);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(s);
  }
  return out.sort((x, y) => compareAttempts(x.attempt, y.attempt));
}

const sym = (o: TestResult['outcome'] | 'missing') =>
  o === 'passed' ? 'PASS' : isFailure(o) ? 'FAIL' : o === 'skipped' ? 'SKIP' : 'MISSING';

function shortSha(sha: string) {
  return sha.slice(0, 7);
}

function describe(e: Evidence): string {
  return `run ${e.runId} attempt ${e.runAttempt}`;
}

function toEvidence(shard: AttemptShard, r: TestResult | undefined, relation: Evidence['relation']): Evidence {
  const a = shard.attempt;
  const e: Evidence = {
    runId: a.runId,
    runAttempt: a.runAttempt,
    jobKey: a.jobKey,
    sha: a.sha,
    settingsKey: a.settingsKey,
    outcome: r ? r.outcome : 'missing',
    recordedAt: a.recordedAt,
    links: a.links,
    relation,
  };
  if (r?.fingerprint) e.fingerprint = r.fingerprint;
  if (r?.message) e.message = r.message;
  if (r) e.durationMs = r.durationMs;
  if (r?.reruns.length) e.inReportReruns = r.reruns;
  return e;
}

interface History {
  outcomes: Array<{ shard: AttemptShard; result: TestResult }>;
}

/**
 * Classify every test on `sha` using only executions with identical settings. Other commits are
 * used for context (new failure vs. broken vs. recovering) but never to call a test flaky.
 */
export function analyze(
  allShards: AttemptShard[],
  target: { repo: string; sha: string },
  options: Partial<ClassifyOptions> = {},
  now: Date = new Date(),
): AnalysisReport {
  const opts: ClassifyOptions = { ...DEFAULT_CLASSIFY_OPTIONS, ...options };
  const shards = dedupeShards(allShards.filter((s) => s.attempt.repo.toLowerCase() === target.repo.toLowerCase()));
  const sha = target.sha.toLowerCase();
  const onTarget = shards.filter((s) => s.attempt.sha.toLowerCase() === sha);
  const firstTarget = onTarget[0]?.attempt;
  const prior = firstTarget ? shards.filter((s) => s.attempt.sha.toLowerCase() !== sha && compareAttempts(s.attempt, firstTarget) < 0) : [];

  // History per (settings, test), oldest first.
  const history = new Map<string, History>();
  for (const s of prior) {
    for (const r of s.results) {
      if (r.outcome === 'skipped') continue;
      const k = `${s.attempt.settingsKey}\0${r.testId}`;
      const h = history.get(k) ?? { outcomes: [] };
      h.outcomes.push({ shard: s, result: r });
      history.set(k, h);
    }
  }

  // Target attempts grouped by settings key.
  const bySettings = new Map<string, AttemptShard[]>();
  for (const s of onTarget) {
    const list = bySettings.get(s.attempt.settingsKey) ?? [];
    list.push(s);
    bySettings.set(s.attempt.settingsKey, list);
  }

  // Per test, outcome summary under every settings key (for the "other settings" note).
  const perTestSettings = new Map<string, Map<string, string[]>>();
  for (const [sk, list] of bySettings) {
    for (const s of list) {
      for (const r of s.results) {
        const m = perTestSettings.get(r.testId) ?? new Map<string, string[]>();
        const o = m.get(sk) ?? [];
        o.push(sym(r.outcome));
        m.set(sk, o);
        perTestSettings.set(r.testId, m);
      }
    }
  }

  const findings: Finding[] = [];
  const stateCounts: Record<TestState, number> = {
    healthy: 0,
    'new-failure': 0,
    broken: 0,
    'suspected-flaky': 0,
    'confirmed-flaky': 0,
    recovering: 0,
  };
  let groups = 0;

  for (const [sk, list] of bySettings) {
    const testIds = new Map<string, TestResult>();
    for (const s of list) for (const r of s.results) if (!testIds.has(r.testId)) testIds.set(r.testId, r);

    for (const [testId, sample] of testIds) {
      const seenRuns = new Set<string>();
      const evidence: Evidence[] = list.map((s) => {
        const r = s.results.find((x) => x.testId === testId);
        const relation: Evidence['relation'] = seenRuns.size === 0 ? 'first' : seenRuns.has(s.attempt.runId) ? 'retry' : 'independent';
        seenRuns.add(s.attempt.runId);
        return toEvidence(s, r, relation);
      });
      const executed = evidence.filter((e) => e.outcome !== 'missing' && e.outcome !== 'skipped');
      if (!executed.length) continue; // skipped/missing everywhere: nothing to judge
      groups++;

      const fails = executed.filter((e) => isFailure(e.outcome));
      const passes = executed.filter((e) => e.outcome === 'passed');
      const inReportFlaky = passes.filter((e) => e.inReportReruns?.some((r) => r.kind === 'flaky'));
      const pattern = executed.map((e) => sym(e.outcome)).join('→');
      const missingIn = evidence.filter((e) => e.outcome === 'missing').map((e) => ({ runId: e.runId, runAttempt: e.runAttempt }));

      const h = history.get(`${sk}\0${testId}`)?.outcomes ?? [];
      const priorFailures = h.filter((x) => isFailure(x.result.outcome)).length;
      const priorPasses = h.filter((x) => x.result.outcome === 'passed').length;
      let trailingPriorPasses = 0;
      for (let i = h.length - 1; i >= 0 && h[i]!.result.outcome === 'passed'; i--) trailingPriorPasses++;
      let trailingPriorFails = 0;
      for (let i = h.length - 1; i >= 0 && isFailure(h[i]!.result.outcome); i--) trailingPriorFails++;

      const fingerprints = [...new Set(fails.map((e) => e.fingerprint).filter((x): x is string => !!x))];
      const lastPriorFp = [...h].reverse().find((x) => x.result.fingerprint)?.result.fingerprint;
      const fingerprintChanged = fingerprints.length > 1 || (!!lastPriorFp && fingerprints.length > 0 && !fingerprints.includes(lastPriorFp));

      let state: TestState;
      let confidence: Finding['confidence'] = 'high';
      let explanation: string;
      const where = `on commit ${shortSha(sha)} with identical test settings (${sk})`;
      const extraEvidence: Evidence[] = [];

      if (fails.length && passes.length) {
        state = 'confirmed-flaky';
        const f = fails[0]!;
        const p = passes.find((e) => compareEvidence(e, f) !== 0) ?? passes[0]!;
        const kind = f.runId === p.runId ? 'a re-run attempt of the same workflow run' : 'an independent workflow run';
        explanation = `Failed in ${describe(f)} and passed in ${describe(p)} (${kind}) ${where}. Same code, same settings, different result.`;
      } else if (!fails.length && inReportFlaky.length) {
        state = 'suspected-flaky';
        confidence = 'medium';
        explanation = `Passed only after the test framework re-ran it inside ${describe(inReportFlaky[0]!)} ${where}. In-process reruns share state, so this needs a fail→pass across separate attempts to be confirmed.`;
      } else if (fails.length) {
        const consecutive = fails.length + trailingPriorFails;
        if (fails.length >= opts.brokenMinRuns) {
          state = 'broken';
          explanation = `Failed in all ${fails.length} executions ${where}${fingerprints.length === 1 ? ' with the same error fingerprint' : ''}. Consistent failure — not flaky.`;
        } else if (consecutive >= opts.brokenMinRuns) {
          state = 'broken';
          confidence = 'medium';
          const hist = h.slice(h.length - trailingPriorFails);
          extraEvidence.push(...hist.map((x) => toEvidence(x.shard, x.result, 'independent')));
          explanation = `Failed in the last ${consecutive} executions with these settings (${fails.length} on ${shortSha(sha)}, ${trailingPriorFails} on earlier commits) with no pass in between. Consistent failure — not flaky.`;
        } else {
          state = 'new-failure';
          explanation =
            `Failed in ${describe(fails[0]!)} ${where}. ` +
            (priorFailures
              ? `It also failed ${priorFailures} time(s) on earlier commits, but code changed in between, so that is not same-commit evidence. `
              : 'No earlier failure recorded. ') +
            'Not called flaky until it passes on this same commit and settings.';
        }
      } else {
        const consecutivePasses = trailingPriorPasses + passes.length;
        if (priorFailures > 0 && consecutivePasses < opts.recoveryRuns) {
          state = 'recovering';
          confidence = 'medium';
          explanation = `Passing now, but failed ${priorFailures} time(s) on earlier commits; ${consecutivePasses} consecutive pass(es) so far, ${opts.recoveryRuns} needed to call it healthy.`;
        } else {
          state = 'healthy';
          explanation = '';
        }
      }

      stateCounts[state]++;
      if (state === 'healthy') continue;

      const others = perTestSettings.get(testId);
      const otherSettings = others
        ? [...others].filter(([k]) => k !== sk).map(([k, o]) => ({ settingsKey: k, outcomes: o.join('→') }))
        : [];

      findings.push({
        state,
        testId,
        idHash: sample.idHash,
        name: sample.name,
        file: sample.file,
        sha,
        settingsKey: sk,
        pattern,
        confidence,
        explanation,
        evidence: [...extraEvidence, ...evidence],
        fingerprints,
        fingerprintChanged,
        missingIn,
        otherSettings,
        history: { priorFailures, priorPasses, consecutivePassesSinceFailure: priorFailures ? trailingPriorPasses + passes.length : 0 },
      });
    }
  }

  findings.sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || a.testId.localeCompare(b.testId) || a.settingsKey.localeCompare(b.settingsKey));

  return {
    schema: 'flakeprint.report/v1',
    detectorVersion: DETECTOR_VERSION,
    repo: target.repo,
    sha,
    generatedAt: now.toISOString(),
    options: opts,
    inputs: onTarget.map(({ attempt: a }) => ({
      runId: a.runId,
      runAttempt: a.runAttempt,
      jobKey: a.jobKey,
      job: a.job,
      settingsKey: a.settingsKey,
      testOutcome: a.testOutcome,
      counts: a.counts,
      links: a.links,
      recordedAt: a.recordedAt,
    })),
    counts: { tests: groups, executions: onTarget.length, ...stateCounts },
    findings,
    clusters: clusterFingerprints(onTarget, opts.simhashThreshold),
  };
}

function compareEvidence(a: Evidence, b: Evidence): number {
  return a.runId === b.runId && a.runAttempt === b.runAttempt && a.jobKey === b.jobKey ? 0 : 1;
}

/** Group failures on the target commit by fingerprint and link near-duplicates by SimHash. */
export function clusterFingerprints(shards: AttemptShard[], threshold: number): FingerprintCluster[] {
  const map = new Map<string, FingerprintCluster>();
  for (const s of shards) {
    for (const r of s.results) {
      if (!r.fingerprint) continue;
      const c = map.get(r.fingerprint) ?? { fingerprint: r.fingerprint, occurrences: 0, tests: [], nearDuplicates: [] };
      if (r.simhash) c.simhash = r.simhash;
      if (r.failureKind) c.failureKind = r.failureKind;
      if (!c.sampleMessage && r.message) c.sampleMessage = r.message.split('\n', 1)[0]!;
      c.occurrences++;
      if (!c.tests.includes(r.testId)) c.tests.push(r.testId);
      map.set(r.fingerprint, c);
    }
  }
  const list = [...map.values()];
  for (const a of list) {
    for (const b of list) {
      if (a === b || !a.simhash || !b.simhash) continue;
      if (hammingDistance(a.simhash, b.simhash) <= threshold) a.nearDuplicates.push(b.fingerprint);
    }
  }
  return list.sort((a, b) => b.occurrences - a.occurrences || a.fingerprint.localeCompare(b.fingerprint));
}
