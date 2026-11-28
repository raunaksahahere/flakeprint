import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildSettings, parseTestOutcome, readContext } from '../../src/context.ts';
import { md, renderSummary } from '../../src/summary.ts';

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
});

function ghEnv(event: unknown, extra: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'fp-ctx-'));
  const eventPath = join(dir, 'event.json');
  writeFileSync(eventPath, JSON.stringify(event));
  Object.assign(process.env, {
    GITHUB_REPOSITORY: 'acme/app', GITHUB_SHA: 'a'.repeat(40), GITHUB_RUN_ID: '99', GITHUB_RUN_ATTEMPT: '2', GITHUB_JOB: 'test',
    GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: eventPath, GITHUB_WORKFLOW_REF: 'acme/app/.github/workflows/ci.yml@refs/pull/7/merge',
    RUNNER_OS: 'Linux', RUNNER_ARCH: 'X64', ...extra,
  });
}

describe('context', () => {
  it('parses workflow file, PR number and same-repo PRs', () => {
    ghEnv({ pull_request: { number: 7, head: { repo: { full_name: 'acme/app' } } } });
    const c = readContext();
    expect(c.workflowFile).toBe('.github/workflows/ci.yml');
    expect(c.prNumber).toBe(7);
    expect(c.isForkPr).toBe(false);
    expect(c.runAttempt).toBe(2);
  });

  it('detects fork PRs', () => {
    ghEnv({ pull_request: { number: 8, head: { repo: { full_name: 'stranger/app' } } } });
    expect(readContext().isForkPr).toBe(true);
  });

  it('settings include matrix and extra; workflow ref is not part of settings', () => {
    ghEnv({});
    const c = readContext();
    expect(buildSettings(c, '{"node":24,"os":"ubuntu"}', ' suite=unit ')).toEqual({
      workflow: '.github/workflows/ci.yml', job: 'test', os: 'Linux', arch: 'X64', matrix: { node: 24, os: 'ubuntu' }, extra: 'suite=unit',
    });
    expect(buildSettings(c, 'null', '').matrix).toBeUndefined();
  });

  it('test outcome parsing', () => {
    expect(parseTestOutcome('failure')).toBe('failure');
    expect(parseTestOutcome(' Success ')).toBe('success');
    expect(parseTestOutcome('')).toBe('unknown');
  });
});

describe('summary', () => {
  it('escapes untrusted test names', () => {
    expect(md('<img src=x onerror=alert(1)> | [x](javascript:1)')).toBe('&lt;img src=x onerror=alert(1)&gt; \\| \\[x\\](javascript:1)');
  });

  it('renders inputs and warnings even without a report', () => {
    const out = renderSummary({
      attempt: {
        schema: 'flakeprint.attempt/v1', detectorVersion: 'd', repo: 'acme/app', sha: 'a'.repeat(40), ref: '', event: 'push', runId: '1', runAttempt: 1,
        workflow: 'ci.yml', job: 'test', jobKey: 'j_1', settings: { workflow: 'ci.yml', job: 'test', os: 'Linux', arch: 'X64' }, settingsKey: 's_1',
        links: { run: 'https://github.com/acme/app/actions/runs/1', attempt: 'https://github.com/acme/app/actions/runs/1/attempts/1' },
        testOutcome: 'failure', recordedAt: '', counts: { total: 0, passed: 0, failed: 0, error: 0, skipped: 0 }, reports: [],
      },
      shardPath: 'runs/x', writeStatus: 'not written: dry-run', dataBranch: 'flakeprint-data', reportFiles: [], warnings: ['No JUnit <xml>'],
    });
    expect(out).toContain('test step outcome: **failure**');
    expect(out).toContain('not written: dry-run');
    expect(out).toContain('No JUnit &lt;xml&gt;');
  });
});
