import { describe, expect, it } from 'vitest';
import { scanWorkflow, suggestStep } from '../src/index.ts';

const wf = `name: ci
on: [push]
permissions:
  contents: read
jobs:
  test:
    runs-on: ubuntu-latest
    strategy:
      matrix:
        node: [22, 24]
    steps:
      - uses: actions/checkout@v7
      - name: Unit tests
        run: |
          pnpm install
          pnpm vitest run --reporter=junit
      - uses: raunaksahahere/flakeprint@v0
  lint:
    runs-on: ubuntu-latest
    steps:
      - run: pnpm lint
`;

describe('setup wizard', () => {
  it('detects jobs, framework, matrix, existing step and problems', () => {
    const s = scanWorkflow('.github/workflows/ci.yml', wf);
    expect(s.usesFlakeprint).toBe(true);
    expect(s.jobs.map((j) => j.id)).toEqual(['test', 'lint']);
    const t = s.jobs[0]!;
    expect(t.framework).toBe('vitest');
    expect(t.hasMatrix).toBe(true);
    expect(t.flakeprintStep).toBe(true);
    expect(s.problems.join('\n')).toMatch(/give the test step an `id:`/);
    expect(s.problems.join('\n')).toMatch(/contents: read/);
    expect(s.jobs[1]!.testStep).toBeUndefined();
  });
  it('generates a step with matrix and status check', () => {
    const y = suggestStep(scanWorkflow('ci.yml', wf).jobs[0], { statusCheck: 'block' });
    expect(y).toContain('matrix: ${{ toJSON(matrix) }}');
    expect(y).toContain('status-check: block');
    expect(y).toContain('statuses: write');
    expect(y).toContain('test-outcome: ${{ steps.tests.outcome }}');
  });
});
