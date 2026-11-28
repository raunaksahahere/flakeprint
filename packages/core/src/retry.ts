import type { TestStats } from './stats.ts';
import type { FailureKind, ParsedReport, ParsedTestCase } from './types.ts';

export interface RetryPolicy {
  enabled: boolean;
  /** Re-runs per failed test. */
  maxRetriesPerTest: number;
  /** Total test re-runs allowed for the whole job. */
  budget: number;
  /** Never retry more than this many distinct failed tests (a mass failure is not flakiness). */
  maxFailedTests: number;
  /** Wait between rounds, doubled each round. */
  backoffMs: number;
  /** Failure kinds never retried (e.g. `crash`). */
  skipKinds: FailureKind[];
  /** Skip tests whose recent history shows the same fingerprint failing every time. */
  skipDeterministic: boolean;
}

export const DEFAULT_RETRY_POLICY: RetryPolicy = { enabled: true, maxRetriesPerTest: 2, budget: 20, maxFailedTests: 10, backoffMs: 1000, skipKinds: [], skipDeterministic: true };

export interface FailedCase {
  key: string;
  case: ParsedTestCase;
  fingerprint?: string;
  failureKind?: FailureKind;
  testId?: string;
}

export interface RetryPlan {
  retry: FailedCase[];
  skip: Array<{ key: string; reason: string }>;
}

export function caseKey(c: Pick<ParsedTestCase, 'file' | 'classname' | 'name'>): string {
  return `${c.file ?? ''}::${c.classname}::${c.name}`;
}

/** Decide which failures to re-run. Deterministic-looking failures are not retried. */
export function planRetries(failed: FailedCase[], policy: RetryPolicy, history: TestStats[] = []): RetryPlan {
  const plan: RetryPlan = { retry: [], skip: [] };
  if (!policy.enabled) {
    plan.skip.push(...failed.map((f) => ({ key: f.key, reason: 'retries disabled' })));
    return plan;
  }
  if (failed.length > policy.maxFailedTests) {
    plan.skip.push(...failed.map((f) => ({ key: f.key, reason: `${failed.length} failures exceed maxFailedTests (${policy.maxFailedTests}); likely a real breakage` })));
    return plan;
  }
  const byId = new Map(history.map((s) => [s.testId, s]));
  for (const f of failed) {
    if (f.failureKind && policy.skipKinds.includes(f.failureKind)) {
      plan.skip.push({ key: f.key, reason: `failure kind ${f.failureKind} is never retried` });
      continue;
    }
    const s = f.testId ? byId.get(f.testId) : undefined;
    if (policy.skipDeterministic && s) {
      const recent = s.timeline.slice(-3);
      if (recent.length >= 2 && recent.every((e) => e.failed && e.fingerprint && e.fingerprint === f.fingerprint) && s.flipCommits === 0) {
        plan.skip.push({ key: f.key, reason: `deterministic: failed the last ${recent.length} runs with the same fingerprint and never passed on a retry` });
        continue;
      }
    }
    plan.retry.push(f);
  }
  return plan;
}

export type Framework = 'pytest' | 'vitest' | 'jest' | 'go' | 'playwright' | 'custom';

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/**
 * Command (argv) that re-runs only the given tests and writes JUnit XML to `report`.
 * `custom` uses a template with {tests} (space-separated quoted IDs), {regex} and {report}.
 */
export function rerunArgv(framework: Framework, cases: ParsedTestCase[], report: string, template?: string): { argv: string[]; env: Record<string, string> } {
  const names = [...new Set(cases.map((c) => c.name))];
  const regex = `^(${names.map(escapeRegex).join('|')})$`;
  switch (framework) {
    case 'pytest': {
      const ids = cases.map((c) => {
        const cls = c.classname.split('.').pop() ?? '';
        const file = c.file ?? c.classname.replace(/\./g, '/').replace(/\/[^/]*$/, '') + '.py';
        return /^Test/.test(cls) ? `${file}::${cls}::${c.name}` : `${file}::${c.name}`;
      });
      return { argv: ['pytest', ...ids, `--junitxml=${report}`, '-p', 'no:cacheprovider'], env: {} };
    }
    case 'vitest':
      return { argv: ['npx', 'vitest', 'run', ...new Set(cases.map((c) => c.file).filter((x): x is string => !!x)), '-t', names.map(escapeRegex).join('|'), '--reporter=junit', `--outputFile.junit=${report}`], env: {} };
    case 'jest':
      return { argv: ['npx', 'jest', ...new Set(cases.map((c) => c.file).filter((x): x is string => !!x)), '-t', names.map(escapeRegex).join('|'), '--reporters=jest-junit'], env: { JEST_JUNIT_OUTPUT_FILE: report } };
    case 'go':
      return { argv: ['gotestsum', `--junitfile=${report}`, '--', '-run', regex, '-count=1', './...'], env: {} };
    case 'playwright':
      return { argv: ['npx', 'playwright', 'test', '-g', names.map(escapeRegex).join('|'), '--reporter=junit'], env: { PLAYWRIGHT_JUNIT_OUTPUT_NAME: report } };
    case 'custom': {
      if (!template) throw new Error('custom framework needs a --rerun template');
      const cmd = template.replaceAll('{tests}', cases.map((c) => shellQuote(caseKey(c))).join(' ')).replaceAll('{names}', names.map(shellQuote).join(' ')).replaceAll('{regex}', shellQuote(regex)).replaceAll('{report}', shellQuote(report));
      return { argv: ['sh', '-c', cmd], env: {} };
    }
  }
}

export interface RetryRound {
  report: ParsedReport;
  durationMs: number;
}

/**
 * Merge retry rounds into the original report. A test that failed and then passed stays visible as
 * passed **with** its original failure kept as an in-report `flaky` rerun (like Surefire's
 * `<flakyFailure>`), so Flakeprint classifies it as suspected flaky. A test that kept failing stays
 * failed with its retries attached as `rerun`. Nothing turns green silently.
 */
export function mergeRetries(original: ParsedReport, rounds: RetryRound[]): { report: ParsedReport; recovered: string[]; stillFailing: string[] } {
  const byKey = (r: ParsedReport) => new Map(r.cases.map((c) => [caseKey(c), c]));
  const roundMaps = rounds.map((r) => byKey(r.report));
  const recovered: string[] = [];
  const stillFailing: string[] = [];
  const cases = original.cases.map((c) => {
    if (c.outcome !== 'failed' && c.outcome !== 'error') return c;
    const k = caseKey(c);
    const tries = roundMaps.map((m) => m.get(k)).filter((x): x is ParsedTestCase => !!x);
    if (!tries.length) return c;
    const firstPass = tries.findIndex((t) => t.outcome === 'passed');
    const failures = [c, ...(firstPass === -1 ? tries : tries.slice(0, firstPass))].filter((t) => t.outcome === 'failed' || t.outcome === 'error');
    if (firstPass !== -1) {
      recovered.push(k);
      const pass = tries[firstPass]!;
      return {
        ...c,
        outcome: 'passed' as const,
        durationMs: pass.durationMs,
        reruns: [...c.reruns, ...failures.map((f) => ({ kind: 'flaky' as const, outcome: (f.outcome === 'error' ? 'error' : 'failed') as 'failed' | 'error', ...(f.message ? { message: f.message } : {}), ...(f.details ? { details: f.details } : {}), ...(f.failureType ? { type: f.failureType } : {}) }))],
        properties: { ...c.properties, 'flakeprint.retry.original': c.outcome, 'flakeprint.retry.attempts': String(firstPass + 1) },
      };
    }
    stillFailing.push(k);
    return {
      ...c,
      reruns: [...c.reruns, ...tries.map((f) => ({ kind: 'rerun' as const, outcome: (f.outcome === 'error' ? 'error' : 'failed') as 'failed' | 'error', ...(f.message ? { message: f.message } : {}), ...(f.details ? { details: f.details } : {}) }))],
      properties: { ...c.properties, 'flakeprint.retry.original': c.outcome, 'flakeprint.retry.attempts': String(tries.length) },
    };
  });
  return { report: { ...original, cases, warnings: [...original.warnings, ...rounds.flatMap((r) => r.report.warnings)] }, recovered, stillFailing };
}

const xmlEsc = (s: string) => s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
const cdata = (s: string) => `<![CDATA[${s.replace(/]]>/g, ']]]]><![CDATA[>')}]]>`;

/** Serialise a parsed report as JUnit XML (Surefire dialect for in-report reruns). */
export function toJUnitXml(r: ParsedReport, suiteName = 'flakeprint'): string {
  const counts = { tests: r.cases.length, failures: r.cases.filter((c) => c.outcome === 'failed').length, errors: r.cases.filter((c) => c.outcome === 'error').length, skipped: r.cases.filter((c) => c.outcome === 'skipped').length };
  const body = r.cases
    .map((c) => {
      const attrs = [`classname="${xmlEsc(c.classname)}"`, `name="${xmlEsc(c.name)}"`, `time="${(c.durationMs / 1000).toFixed(3)}"`, ...(c.file ? [`file="${xmlEsc(c.file)}"`] : []), ...(c.line !== undefined ? [`line="${c.line}"`] : [])].join(' ');
      const inner: string[] = [];
      const props = Object.entries(c.properties);
      if (props.length) inner.push(`<properties>${props.map(([k, v]) => `<property name="${xmlEsc(k)}" value="${xmlEsc(v)}"/>`).join('')}</properties>`);
      if (c.outcome === 'failed' || c.outcome === 'error') inner.push(`<${c.outcome === 'error' ? 'error' : 'failure'}${c.message ? ` message="${xmlEsc(c.message)}"` : ''}${c.failureType ? ` type="${xmlEsc(c.failureType)}"` : ''}>${c.details ? cdata(c.details) : ''}</${c.outcome === 'error' ? 'error' : 'failure'}>`);
      if (c.outcome === 'skipped') inner.push(`<skipped${c.message ? ` message="${xmlEsc(c.message)}"` : ''}/>`);
      for (const rr of c.reruns) {
        const tag = `${rr.kind === 'flaky' ? 'flaky' : 'rerun'}${rr.outcome === 'error' ? 'Error' : 'Failure'}`;
        inner.push(`<${tag}${rr.message ? ` message="${xmlEsc(rr.message)}"` : ''}${rr.type ? ` type="${xmlEsc(rr.type)}"` : ''}>${rr.details ? `<stackTrace>${cdata(rr.details)}</stackTrace>` : ''}</${tag}>`);
      }
      return `    <testcase ${attrs}>${inner.join('')}</testcase>`;
    })
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites>\n  <testsuite name="${xmlEsc(suiteName)}" tests="${counts.tests}" failures="${counts.failures}" errors="${counts.errors}" skipped="${counts.skipped}">\n${body}\n  </testsuite>\n</testsuites>\n`;
}

export interface RetryAccounting {
  retried: number;
  recovered: number;
  stillFailing: number;
  skippedDeterministic: number;
  retryMs: number;
  ciMinutes: number;
  estimatedCostUsd: number;
}

export function retryAccounting(plan: RetryPlan, merged: { recovered: string[]; stillFailing: string[] }, rounds: RetryRound[], costPerMinuteUsd = 0.008): RetryAccounting {
  const retryMs = rounds.reduce((t, r) => t + r.durationMs, 0);
  return {
    retried: plan.retry.length,
    recovered: merged.recovered.length,
    stillFailing: merged.stillFailing.length,
    skippedDeterministic: plan.skip.filter((s) => s.reason.startsWith('deterministic')).length,
    retryMs,
    ciMinutes: Math.round((retryMs / 60_000) * 100) / 100,
    estimatedCostUsd: Math.round((retryMs / 60_000) * costPerMinuteUsd * 1000) / 1000,
  };
}
