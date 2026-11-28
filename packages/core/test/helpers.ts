import { buildResults, countResults, jobKey, parseJUnitXml, settingsKey } from '../src/index.ts';
import type { AttemptShard, TestSettings } from '../src/index.ts';

export type O = 'P' | 'F' | 'S' | '-';

/** Build JUnit XML for tests with outcomes P(ass) F(ail) S(kip); '-' omits the test. */
export function junit(tests: Record<string, O>, failMsg = 'expected 1 to be 2'): string {
  const cases = Object.entries(tests)
    .filter(([, o]) => o !== '-')
    .map(([name, o]) => {
      const body = o === 'F' ? `<failure message="${failMsg}">at t (/home/runner/work/r/r/t.test.ts:1:1)</failure>` : o === 'S' ? '<skipped/>' : '';
      return `<testcase classname="suite" name="${name}" file="t.test.ts" time="0.01">${body}</testcase>`;
    });
  return `<testsuites><testsuite name="suite">${cases.join('')}</testsuite></testsuites>`;
}

export const SHA_A = 'a'.repeat(40);
export const SHA_B = 'b'.repeat(40);
export const SHA_C = 'c'.repeat(40);

export function shard(opts: {
  sha?: string;
  runId: number;
  attempt?: number;
  tests: Record<string, O>;
  settings?: Partial<TestSettings>;
  failMsg?: string;
  repo?: string;
}): AttemptShard {
  const settings: TestSettings = { workflow: '.github/workflows/ci.yml', job: 'test', os: 'Linux', arch: 'X64', ...opts.settings };
  const results = buildResults([parseJUnitXml(junit(opts.tests, opts.failMsg), 'junit.xml')]);
  const attempt = opts.attempt ?? 1;
  const repo = opts.repo ?? 'acme/app';
  const runUrl = `https://github.com/${repo}/actions/runs/${opts.runId}`;
  const counts = countResults(results);
  return {
    attempt: {
      schema: 'flakeprint.attempt/v1',
      detectorVersion: 'test',
      repo,
      sha: opts.sha ?? SHA_A,
      ref: 'refs/heads/main',
      event: 'push',
      runId: String(opts.runId),
      runAttempt: attempt,
      workflow: settings.workflow,
      job: settings.job,
      jobKey: jobKey(settings),
      settings,
      settingsKey: settingsKey(settings),
      links: { run: runUrl, attempt: `${runUrl}/attempts/${attempt}`, job: `${runUrl}/job/${opts.runId * 10 + attempt}` },
      testOutcome: counts.failed + counts.error > 0 ? 'failure' : 'success',
      recordedAt: new Date(Date.UTC(2026, 10, 3, 0, 0, opts.runId % 60, attempt)).toISOString(),
      counts,
      reports: ['junit.xml'],
    },
    results,
  };
}
