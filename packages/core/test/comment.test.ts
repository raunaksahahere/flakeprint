import { describe, expect, it } from 'vitest';
import { COMMENT_MARKER, analyze, renderPrComment, reviewLabel, statusDecision } from '../src/index.ts';
import { SHA_A, SHA_B, shard } from './helpers.ts';

const target = { repo: 'acme/app', sha: SHA_A };

describe('sticky PR comment', () => {
  const shards = [
    shard({ sha: SHA_B, runId: 1, tests: { known: 'F', regress: 'P', newflake: 'P', rec: 'F' } }),
    shard({ sha: SHA_A, runId: 5, attempt: 1, tests: { known: 'F', regress: 'F', newflake: 'F', rec: 'P' } }),
    shard({ sha: SHA_A, runId: 5, attempt: 2, tests: { known: 'P', regress: '-', newflake: 'P', rec: 'P' } }),
  ];
  const report = analyze(shards, target);

  it('labels findings for reviewers', () => {
    const by = Object.fromEntries(report.findings.map((f) => [f.name, reviewLabel(f)]));
    expect(by).toEqual({ known: 'known flake', newflake: 'new flake', regress: 'regression', rec: 'recovery' });
  });

  it('starts with the marker, groups findings and links failed vs passed attempts', () => {
    const body = renderPrComment(report, { dashboardUrl: 'https://fp.example/run' });
    expect(body.startsWith(COMMENT_MARKER)).toBe(true);
    expect(body.indexOf('Regressions')).toBeLessThan(body.indexOf('New flaky'));
    expect(body.indexOf('New flaky')).toBeLessThan(body.indexOf('Known flaky'));
    expect(body).toContain('Failed in | [❌ run 5 #1](https://github.com/acme/app/actions/runs/5/job/51)');
    expect(body).toContain('Passed in | [✅ run 5 #2](https://github.com/acme/app/actions/runs/5/job/52)');
    expect(body).toContain('`fp_');
    expect(body).toContain('[dashboard](https://fp.example/run)');
    expect(body).toContain('<details>');
  });

  it('escapes untrusted test names', () => {
    const r = analyze([shard({ runId: 1, attempt: 1, tests: { '<img src=x onerror=1>': 'F' } }), shard({ runId: 1, attempt: 2, tests: { '<img src=x onerror=1>': 'P' } })], target);
    const body = renderPrComment(r);
    // Inside a Markdown code span the text is literal; everywhere else it must be escaped.
    expect(body.replace(/`[^`\n]*`/g, '')).not.toContain('<img');
    expect(body).toContain('&lt;img');
  });

  it('says so when nothing is wrong', () => {
    expect(renderPrComment(analyze([shard({ runId: 1, tests: { a: 'P' } })], target))).toContain('No flaky, broken or new failures');
  });
});

describe('status policy', () => {
  const flakyOnly = analyze([shard({ runId: 1, attempt: 1, tests: { a: 'F' } }), shard({ runId: 1, attempt: 2, tests: { a: 'P' } })], target);
  const regression = analyze([shard({ runId: 1, tests: { a: 'F' } })], target);
  it('off posts nothing', () => expect(statusDecision(regression, 'off')).toBeUndefined());
  it('warn never fails', () => expect(statusDecision(regression, 'warn')!.state).toBe('success'));
  it('block fails on regressions only', () => {
    expect(statusDecision(regression, 'block')!.state).toBe('failure');
    expect(statusDecision(flakyOnly, 'block')!.state).toBe('success');
  });
  it('never blocks when Flakeprint could not analyse', () => {
    expect(statusDecision(undefined, 'block')).toEqual({ state: 'success', description: expect.stringContaining('not blocking') });
  });
});
