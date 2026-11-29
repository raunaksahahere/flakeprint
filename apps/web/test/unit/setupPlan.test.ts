import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { ACTION_REF, planSetup, planWorkflow, setupPrBody } from '../../src/features/actions/setupPlan';

type Doc = { permissions?: unknown; jobs: Record<string, { permissions?: Record<string, string> | string; steps: Array<Record<string, any>> }> };
const ok = (path: string, text: string) => {
  const p = planWorkflow(path, text);
  if (!p.ok) throw new Error(p.reason);
  return { p, doc: parse(p.content) as Doc };
};
const W = '.github/workflows/ci.yml';

describe('planWorkflow (Setup Flakeprint)', () => {
  it('adds an id, the step right after the tests, and job permissions; keeps comments and other jobs', () => {
    const text = [
      'name: ci',
      'on: [push]',
      '# keep me',
      'jobs:',
      '  lint:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - run: npm run lint',
      '  test:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - uses: actions/checkout@v7',
      '      - name: Unit tests # comment',
      '        run: npx vitest run',
      '      - name: After',
      '        run: echo done',
      '',
    ].join('\n');
    const { p, doc } = ok(W, text);
    expect(p.content).toContain('# keep me');
    expect(p.content).toContain('      - id: tests\n        name: Unit tests # comment\n        run: npx vitest run');
    const steps = doc.jobs.test!.steps;
    expect(steps.map((s) => s.name ?? s.uses)).toEqual(['actions/checkout@v7', 'Unit tests # comment'.replace(' # comment', ''), 'Flakeprint', 'After']);
    expect(steps[1]!.id).toBe('tests');
    expect(steps[2]).toMatchObject({ uses: ACTION_REF, if: '${{ !cancelled() }}', with: { results: 'reports/junit*.xml', 'test-outcome': '${{ steps.tests.outcome }}' } });
    expect(doc.jobs.test!.permissions).toEqual({ contents: 'write', actions: 'read', 'pull-requests': 'write' });
    expect(doc.jobs.lint).toEqual({ 'runs-on': 'ubuntu-latest', steps: [{ run: 'npm run lint' }] });
    expect(p.framework).toBe('vitest');
    // Only lines were added: every original line is still there, in order.
    const out = p.content.split('\n');
    let i = 0;
    for (const line of text.split('\n')) {
      while (i < out.length && out[i] !== line && !(line.includes('Unit tests') && out[i]!.includes('Unit tests'))) i++;
      expect(i, line).toBeLessThan(out.length);
    }
  });

  it('reuses an existing step id, passes the matrix, and keeps a run: | block intact', () => {
    const text = 'on: push\njobs:\n  t:\n    strategy:\n      matrix:\n        node: [20, 22]\n    runs-on: ubuntu-latest\n    steps:\n    - id: unit\n      run: |\n        npm ci\n        npm test\n    - run: echo after\n';
    const { p, doc } = ok(W, text);
    const steps = doc.jobs.t!.steps;
    expect(steps[0]).toEqual({ id: 'unit', run: 'npm ci\nnpm test\n' });
    expect(steps[1]!.with).toEqual({ results: '**/junit*.xml', 'test-outcome': '${{ steps.unit.outcome }}', matrix: '${{ toJSON(matrix) }}' });
    expect(steps[2]).toEqual({ run: 'echo after' });
    expect(p.changes.join(' ')).not.toContain('gave the test step');
  });

  it('merges workflow-level permissions into the job and upgrades a weaker job-level grant', () => {
    const top = 'on: push\npermissions:\n  contents: read\n  issues: write\njobs:\n  t:\n    runs-on: ubuntu-latest\n    steps:\n      - run: pytest\n';
    expect(ok(W, top).doc.jobs.t!.permissions).toEqual({ contents: 'write', issues: 'write', actions: 'read', 'pull-requests': 'write' });
    const job = 'on: push\njobs:\n  t:\n    runs-on: ubuntu-latest\n    permissions:\n      contents: read\n      checks: write\n    steps:\n      - run: go test ./...\n';
    expect(ok(W, job).doc.jobs.t!.permissions).toEqual({ contents: 'write', checks: 'write', actions: 'read', 'pull-requests': 'write' });
    const all = 'on: push\npermissions: write-all\njobs:\n  t:\n    runs-on: ubuntu-latest\n    steps:\n      - run: pytest\n';
    expect(ok(W, all).doc.jobs.t!.permissions).toBeUndefined();
  });

  it('keeps CRLF line endings', () => {
    const { p } = ok(W, 'on: push\r\njobs:\r\n  t:\r\n    runs-on: ubuntu-latest\r\n    steps:\r\n      - run: npm test\r\n');
    expect(p.content.split('\r\n').length).toBeGreaterThan(8);
    expect(p.content.replace(/\r\n/g, '')).not.toContain('\n');
  });

  it('refuses what it cannot edit safely', () => {
    expect(planWorkflow(W, 'on: push\njobs:\n  t:\n    runs-on: x\n    steps:\n      - run: echo hi\n')).toMatchObject({ ok: false, reason: expect.stringContaining('no step that runs tests') });
    expect(planWorkflow(W, 'on: push\npermissions: read-all\njobs:\n  t:\n    runs-on: x\n    steps:\n      - run: npm test\n')).toMatchObject({ ok: false, reason: expect.stringContaining('permissions: read-all') });
    expect(planWorkflow(W, 'on: push\njobs:\n  t:\n    steps:\n      - uses: raunaksahahere/flakeprint@v0\n      - run: npm test\n')).toMatchObject({ ok: false, reason: expect.stringContaining('already uses Flakeprint') });
    expect(planWorkflow(W, 'on: push\njobs:\n  t:\n    steps: [{run: npm test}]\n')).toMatchObject({ ok: false });
  });

  it('planSetup picks the first workflow that can take the step and reports when one already uses Flakeprint', () => {
    const none = { path: '.github/workflows/a.yml', text: 'on: push\njobs:\n  b:\n    runs-on: x\n    steps:\n      - run: make build\n' };
    const tests = { path: '.github/workflows/b.yml', text: 'on: push\njobs:\n  t:\n    runs-on: x\n    steps:\n      - run: npm test\n' };
    const p = planSetup([none, tests]);
    expect(p.ok && p.path).toBe(tests.path);
    if (p.ok) expect(setupPrBody(p, 'octo-dev')).toContain('<!-- flakeprint-setup -->');
    const used = { path: '.github/workflows/c.yml', text: 'on: push\njobs:\n  t:\n    steps:\n      - run: npm test\n      - uses: raunaksahahere/flakeprint@v0\n' };
    expect(planSetup([tests, used])).toMatchObject({ ok: false, already: used.path });
    expect(planSetup([])).toMatchObject({ ok: false, reason: expect.stringContaining('no workflow files') });
  });
});
