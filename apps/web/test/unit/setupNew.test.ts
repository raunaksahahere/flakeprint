import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { scanWorkflow } from '@flakeprint/core';
import { ACTION_REF, NEW_WORKFLOW_PATH, planNewWorkflow } from '../../src/features/actions/setupNew';
import type { ProjectFiles } from '../../src/features/actions/setupNew';
import { planSetup } from '../../src/features/actions/setupPlan';

const proj = (root: string[], text: Record<string, string> = {}): ProjectFiles => ({ root, text, defaultBranch: 'main' });
const pkg = (o: object) => JSON.stringify(o);
type Step = Record<string, any>;
const gen = (p: ProjectFiles) => {
  const r = planNewWorkflow(p);
  if (!r.ok) throw new Error(r.reason);
  const doc = parse(r.content) as { on: any; permissions: any; jobs: { test: { steps: Step[] } } };
  const steps = doc.jobs.test.steps;
  return { r, doc, steps, tests: steps.find((s) => s.id === 'tests')!, fp: steps.at(-1)! };
};

describe('planNewWorkflow (Setup Flakeprint for repos without a test workflow)', () => {
  it('Vitest + npm lockfile: checkout, node with cache, npm ci, JUnit reporter, then Flakeprint', () => {
    const { r, doc, steps, tests, fp } = gen(proj(['package.json', 'package-lock.json', 'src/'], { 'package.json': pkg({ scripts: { test: 'vitest' }, devDependencies: { vitest: '4.0.0' } }) }));
    expect(steps.map((s) => s.uses ?? s.name ?? s.id)).toEqual(['actions/checkout@v7', 'actions/setup-node@v7', 'Install dependencies', 'Run tests', ACTION_REF]);
    expect(steps[1]!.with).toEqual({ 'node-version': 'lts/*', cache: 'npm' });
    expect(steps[2]!.run).toBe('npm ci');
    expect(tests.run).toBe('mkdir -p reports\nnpx vitest run --reporter=default --reporter=junit --outputFile.junit=reports/junit.xml\n');
    expect(fp).toMatchObject({ if: '${{ !cancelled() }}', with: { results: 'reports/junit*.xml', 'test-outcome': '${{ steps.tests.outcome }}' } });
    expect(doc.on).toEqual({ push: { branches: ['main'] }, pull_request: null, workflow_dispatch: null });
    expect(doc.permissions).toEqual({ contents: 'write', actions: 'read', 'pull-requests': 'write' });
    expect(r.framework).toBe('vitest');
    expect(scanWorkflow(NEW_WORKFLOW_PATH, r.content).usesFlakeprint).toBe(true);
  });

  it('pnpm and Yarn use corepack and no setup-node cache; .nvmrc is honoured', () => {
    const p = gen(proj(['package.json', 'pnpm-lock.yaml', '.nvmrc'], { 'package.json': pkg({ devDependencies: { vitest: '4' } }) }));
    expect(p.steps[1]!.with).toEqual({ 'node-version-file': '.nvmrc' });
    expect(p.steps[2]!.run).toBe('corepack enable\npnpm install --frozen-lockfile\n');
    expect(p.tests.run).toContain('pnpm exec vitest run');
    const y1 = gen(proj(['package.json', 'yarn.lock'], { 'package.json': pkg({ devDependencies: { jest: '30', 'jest-junit': '16' } }) }));
    expect(y1.steps[2]!.run).toContain('yarn install --frozen-lockfile');
    expect(y1.tests.run).toContain('yarn jest --ci --reporters=default --reporters=jest-junit');
    expect(y1.tests.env).toEqual({ JEST_JUNIT_OUTPUT_DIR: 'reports', JEST_JUNIT_OUTPUT_NAME: 'junit.xml' });
    const y2 = gen(proj(['package.json', 'yarn.lock', '.yarnrc.yml'], { 'package.json': pkg({ devDependencies: { vitest: '4' } }) }));
    expect(y2.steps[2]!.run).toContain('yarn install --immutable');
  });

  it('node --test, Playwright, and an unknown runner via the test script', () => {
    expect(gen(proj(['package.json'], { 'package.json': pkg({ scripts: { test: 'node --test' } }) })).tests.run).toContain('--test-reporter=junit --test-reporter-destination=reports/junit.xml');
    const pw = gen(proj(['package.json', 'package-lock.json'], { 'package.json': pkg({ devDependencies: { '@playwright/test': '1' } }) }));
    expect(pw.steps[2]!.run).toContain('npx playwright install --with-deps');
    expect(pw.tests.env).toEqual({ PLAYWRIGHT_JUNIT_OUTPUT_NAME: 'reports/junit.xml' });
    const other = gen(proj(['package.json'], { 'package.json': pkg({ scripts: { test: 'mocha' } }) }));
    expect(other.tests.run).toContain('npm test');
    expect(other.steps[1]!.with).toEqual({ 'node-version': 'lts/*' }); // no lockfile → no cache
    expect(other.r.ok && other.r.notes.join(' ')).toContain('write JUnit XML');
  });

  it('Python (pip, Poetry, uv), Go, Maven, Gradle and .NET', () => {
    const pip = gen(proj(['requirements.txt', 'requirements-dev.txt', 'tests/']));
    expect(pip.steps[2]!.run).toBe('python -m pip install --upgrade pip\npip install -r requirements.txt\npip install -r requirements-dev.txt\npip install pytest\n');
    expect(pip.tests.run).toContain('python -m pytest --junitxml=reports/junit.xml');
    expect(gen(proj(['pyproject.toml'], { 'pyproject.toml': '[project]\nname = "x"\n' })).steps[2]!.run).toContain('pip install -e .');
    expect(gen(proj(['pyproject.toml', 'poetry.lock'])).tests.run).toContain('poetry run pytest --junitxml=reports/junit.xml');
    expect(gen(proj(['pyproject.toml', 'uv.lock', '.python-version'])).steps[1]!.with).toEqual({ 'python-version-file': '.python-version' });
    const go = gen(proj(['go.mod', 'main.go']));
    expect(go.tests.run).toContain('go test -json ./... > reports/go-test.json');
    expect(go.fp.with.results).toBe('reports/go-test.json');
    expect(go.steps.some((s) => s.name === 'Install dependencies')).toBe(false);
    expect(gen(proj(['pom.xml', 'mvnw'])).tests.run).toContain('./mvnw -B test');
    expect(gen(proj(['build.gradle.kts'])).fp.with.results).toBe('**/test-results/**/TEST-*.xml');
    const net = gen(proj(['App.sln', 'global.json']));
    expect(net.steps[1]!.with).toEqual({ 'global-json-file': 'global.json' });
    expect(net.tests.run).toContain('dotnet test --logger trx --results-directory reports');
  });

  it('says why instead of guessing', () => {
    const reason = (p: ProjectFiles) => {
      const r = planNewWorkflow(p);
      return r.ok ? '' : r.reason;
    };
    expect(reason(proj([]))).toContain('could not tell how this repository runs its tests');
    expect(reason(proj(['README.md', 'docs/']))).toContain('could not tell');
    expect(reason(proj(['package.json'], { 'package.json': pkg({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }) }))).toBe('package.json has no test script');
    expect(reason(proj(['package.json'], { 'package.json': pkg({ devDependencies: { jest: '30' } }) }))).toContain('add jest-junit');
    expect(reason(proj(['package.json', 'bun.lock'], { 'package.json': pkg({ scripts: { test: 'bun test' } }) }))).toContain('Bun');
    expect(reason(proj(['Cargo.toml']))).toContain('Rust');
    expect(reason(proj(['package.json'], { 'package.json': '{oops' }))).toContain('not valid JSON');
  });

  it('planSetup creates a workflow only when no workflow runs tests', () => {
    const project = proj(['go.mod']);
    const created = planSetup([], project);
    expect(created).toMatchObject({ ok: true, create: true, path: NEW_WORKFLOW_PATH });
    const deployOnly = { path: '.github/workflows/deploy.yml', text: 'on: push\njobs:\n  d:\n    runs-on: x\n    steps:\n      - run: ./deploy.sh\n' };
    expect(planSetup([deployOnly], project)).toMatchObject({ ok: true, create: true });
    // A workflow that runs tests but can't be edited safely is not duplicated.
    const unsafe = { path: '.github/workflows/ci.yml', text: 'on: push\npermissions: read-all\njobs:\n  t:\n    runs-on: x\n    steps:\n      - run: go test ./...\n' };
    expect(planSetup([unsafe], project)).toMatchObject({ ok: false, reason: expect.stringContaining('read-all') });
    expect(planSetup([], proj(['README.md']))).toMatchObject({ ok: false, reason: expect.stringContaining('there are no workflow files yet, and Flakeprint could not tell') });
  });
});
