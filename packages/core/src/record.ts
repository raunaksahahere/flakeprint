import { canonicalJson, shortHash } from './hash.ts';
import { assignIdentities } from './identity.ts';
import { errorFingerprint, failureKind, isTimeout, normalizeErrorText, simhash } from './fingerprint.ts';
import { sanitizeDetails, sanitizeMessage } from './redact.ts';
import type { Counts, ParsedReport, TestResult, TestSettings } from './types.ts';

export const DETECTOR_VERSION = 'flakeprint-detector/0.10.0';

/** Two executions are comparable only if their settings keys are equal. */
export function settingsKey(s: TestSettings): string {
  return 's_' + shortHash(canonicalJson({ ...s, matrix: s.matrix ?? null, extra: s.extra?.trim() || null }), 12);
}

/**
 * Identifies one recording inside a run attempt — used in shard file names. Derived from the full
 * settings (job id, matrix, OS, arch, extra), so two matrix legs, or two Flakeprint steps in one job
 * with different `settings`, never share a shard path.
 */
export function jobKey(s: TestSettings): string {
  return 'j_' + shortHash(canonicalJson({ ...s, matrix: s.matrix ?? null, extra: s.extra?.trim() || null }), 10);
}

export interface BuildResultsOptions {
  workspace?: string;
  /** Literal values to redact in addition to the built-in secret patterns. */
  extraSecrets?: readonly string[];
}

/** Turn parsed reports (all files of one attempt) into normalised, redacted, fingerprinted results. */
export function buildResults(reports: ParsedReport[], opts: BuildResultsOptions = {}): TestResult[] {
  const cases = reports.flatMap((r) => r.cases.map((c) => ({ c, source: r.source })));
  const ids = assignIdentities(cases.map((x) => x.c), opts.workspace);
  const extra = opts.extraSecrets ?? [];
  return cases.map(({ c, source }, i) => {
    const id = ids[i]!;
    const message = sanitizeMessage(c.message, extra);
    const details = sanitizeDetails(c.details, extra);
    const r: TestResult = {
      ...id,
      outcome: c.outcome,
      durationMs: c.durationMs,
      timeout: false,
      reruns: c.reruns.map((rr) => ({
        kind: rr.kind,
        outcome: rr.outcome,
        fingerprint: errorFingerprint(sanitizeMessage(rr.message, extra), sanitizeDetails(rr.details, extra)),
      })),
    };
    if (source) r.report = source;
    if (c.outcome === 'failed' || c.outcome === 'error') {
      r.timeout = isTimeout(message, details, c.failureType);
      r.fingerprint = errorFingerprint(message, details);
      r.simhash = simhash(normalizeErrorText(message, details));
      r.failureKind = failureKind(message, details, c.failureType);
      if (message) r.message = message;
      if (details) r.details = details;
    } else if (c.outcome === 'skipped' && message) {
      r.message = message;
    }
    return r;
  });
}

export function countResults(results: TestResult[]): Counts {
  const c: Counts = { total: results.length, passed: 0, failed: 0, error: 0, skipped: 0 };
  for (const r of results) c[r.outcome]++;
  return c;
}

export function isFailure(o: TestResult['outcome'] | 'missing'): boolean {
  return o === 'failed' || o === 'error';
}
