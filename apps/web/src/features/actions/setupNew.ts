import { scanWorkflow } from '@flakeprint/core';
import { parse } from 'yaml';

/** What "Setup Flakeprint" can see of a repository's root to choose a test command. */
export interface ProjectFiles {
  /** Names at the repository root; directories end with `/`. */
  root: string[];
  /** Text of the few root files read (package.json, pyproject.toml, version files). */
  text: Record<string, string>;
  defaultBranch: string;
}

/** Versions of the official setup actions (checked against their latest releases). */
const V = { checkout: 'actions/checkout@v7', node: 'actions/setup-node@v7', python: 'actions/setup-python@v7', go: 'actions/setup-go@v7', java: 'actions/setup-java@v6', dotnet: 'actions/setup-dotnet@v6' };

/** Root files worth reading before planning. */
export const PROJECT_TEXT_FILES = ['package.json', 'pyproject.toml', '.nvmrc', '.node-version', '.python-version', 'global.json'];

export const NEW_WORKFLOW_PATH = '.github/workflows/flakeprint.yml';
export const ACTION_REF = 'raunaksahahere/flakeprint@v0';

interface Stack {
  stack: string;
  framework: string;
  setup: string[];
  install: string[];
  test: { run: string; env?: Record<string, string> };
  results: string;
  notes: string[];
}

export type NewWorkflowPlan = { ok: true; content: string; stack: string; framework: string; results: string; notes: string[] } | { ok: false; reason: string };

const NPM_DEFAULT_TEST = /no test specified/;
const q = (s: string) => (/^[\w./*@-]+$/.test(s) ? s : JSON.stringify(s));

function node(files: ProjectFiles): Stack | string {
  let pkg: { scripts?: Record<string, string>; dependencies?: Record<string, string>; devDependencies?: Record<string, string>; packageManager?: string };
  try {
    pkg = JSON.parse(files.text['package.json'] ?? '');
  } catch {
    return 'package.json is not valid JSON';
  }
  const has = (n: string) => n in (pkg.dependencies ?? {}) || n in (pkg.devDependencies ?? {});
  const script = pkg.scripts?.test;
  const r = new Set(files.root);
  const pm = r.has('pnpm-lock.yaml') || pkg.packageManager?.startsWith('pnpm') ? 'pnpm' : r.has('yarn.lock') || pkg.packageManager?.startsWith('yarn') ? 'yarn' : r.has('bun.lockb') || r.has('bun.lock') ? 'bun' : 'npm';
  if (pm === 'bun') return 'Bun projects are not set up automatically yet';
  const exec = pm === 'npm' ? 'npx' : pm === 'pnpm' ? 'pnpm exec' : 'yarn';
  const yarnBerry = r.has('.yarnrc.yml');
  const install = pm === 'npm' ? (r.has('package-lock.json') ? 'npm ci' : 'npm install') : pm === 'pnpm' ? 'pnpm install --frozen-lockfile' : yarnBerry ? 'yarn install --immutable' : 'yarn install --frozen-lockfile';
  const versionFile = r.has('.nvmrc') ? '.nvmrc' : r.has('.node-version') ? '.node-version' : undefined;
  // Only npm is cached: setup-node's pnpm/yarn cache needs the tool before corepack enables it.
  const setup = [`- uses: ${V.node}`, '  with:', versionFile ? `    node-version-file: ${versionFile}` : '    node-version: lts/*', ...(pm === 'npm' && r.has('package-lock.json') ? ['    cache: npm'] : [])];
  const pre = pm === 'npm' ? [] : ['corepack enable'];
  const base = { stack: `Node.js (${pm})`, setup, install: [...pre, install] };
  if (has('vitest')) return { ...base, framework: 'vitest', test: { run: `${exec} vitest run --reporter=default --reporter=junit --outputFile.junit=reports/junit.xml` }, results: 'reports/junit*.xml', notes: [`runs Vitest directly (\`${exec} vitest run\`) with a JUnit reporter instead of the \`test\` script`] };
  if (has('jest')) {
    if (!has('jest-junit')) return 'the project uses Jest without jest-junit; add jest-junit to devDependencies, then try again';
    return { ...base, framework: 'jest', test: { run: `${exec} jest --ci --reporters=default --reporters=jest-junit`, env: { JEST_JUNIT_OUTPUT_DIR: 'reports', JEST_JUNIT_OUTPUT_NAME: 'junit.xml' } }, results: 'reports/junit*.xml', notes: [`runs Jest directly (\`${exec} jest --ci\`) with the jest-junit reporter`] };
  }
  if (script && /node\s+--test\b/.test(script)) return { ...base, framework: 'node', test: { run: 'node --test --test-reporter=spec --test-reporter-destination=stdout --test-reporter=junit --test-reporter-destination=reports/junit.xml' }, results: 'reports/junit*.xml', notes: ['runs `node --test` with the built-in JUnit reporter'] };
  if (has('@playwright/test')) {
    return { ...base, install: [...base.install, `${exec} playwright install --with-deps`], framework: 'playwright', test: { run: `${exec} playwright test --reporter=list,junit`, env: { PLAYWRIGHT_JUNIT_OUTPUT_NAME: 'reports/junit.xml' } }, results: 'reports/junit*.xml', notes: ['runs Playwright with the JUnit reporter (browsers are installed first)'] };
  }
  if (!script || NPM_DEFAULT_TEST.test(script)) return 'package.json has no test script';
  return { ...base, framework: 'npm', test: { run: `${pm} test` }, results: '**/junit*.xml', notes: [`runs \`${pm} test\`; Flakeprint did not recognise the test runner, so make that script write JUnit XML (e.g. to reports/junit.xml)`] };
}

function python(files: ProjectFiles): Stack {
  const r = new Set(files.root);
  const pyproject = files.text['pyproject.toml'] ?? '';
  const versionFile = r.has('.python-version');
  const setup = [`- uses: ${V.python}`, '  with:', versionFile ? '    python-version-file: .python-version' : "    python-version: '3.x'"];
  const test = { run: 'python -m pytest --junitxml=reports/junit.xml' };
  const base = { framework: 'pytest', setup, results: 'reports/junit*.xml' };
  if (r.has('uv.lock')) return { ...base, stack: 'Python (uv)', install: ['python -m pip install uv', 'uv sync'], test: { run: 'uv run pytest --junitxml=reports/junit.xml' }, notes: ['installs with `uv sync` and runs pytest with `--junitxml`'] };
  if (r.has('poetry.lock')) return { ...base, stack: 'Python (Poetry)', install: ['python -m pip install poetry', 'poetry install'], test: { run: 'poetry run pytest --junitxml=reports/junit.xml' }, notes: ['installs with `poetry install` and runs pytest with `--junitxml`'] };
  const reqs = ['requirements.txt', 'requirements-dev.txt', 'requirements-test.txt', 'dev-requirements.txt', 'test-requirements.txt'].filter((f) => r.has(f));
  const install = ['python -m pip install --upgrade pip', ...reqs.map((f) => `pip install -r ${f}`), ...(!reqs.length && (/^\[project\]/m.test(pyproject) || r.has('setup.py')) ? ['pip install -e .'] : []), 'pip install pytest'];
  return { ...base, stack: 'Python (pip)', install, test, notes: ['runs pytest with `--junitxml`'] };
}

function detect(files: ProjectFiles): Stack | string {
  const r = new Set(files.root);
  if (r.has('package.json')) return node(files);
  if (['pyproject.toml', 'requirements.txt', 'setup.py', 'setup.cfg', 'pytest.ini', 'tox.ini', 'uv.lock', 'poetry.lock'].some((f) => r.has(f))) return python(files);
  if (r.has('go.mod')) return { stack: 'Go', framework: 'go', setup: [`- uses: ${V.go}`, '  with:', '    go-version-file: go.mod'], install: [], test: { run: 'go test -json ./... > reports/go-test.json' }, results: 'reports/go-test.json', notes: ['runs `go test -json ./...` (Flakeprint reads its output)'] };
  const java = [`- uses: ${V.java}`, '  with:', '    distribution: temurin', "    java-version: '21'"];
  if (r.has('pom.xml')) return { stack: 'Java (Maven)', framework: 'maven', setup: java, install: [], test: { run: `${r.has('mvnw') ? './mvnw' : 'mvn'} -B test` }, results: '**/surefire-reports/TEST-*.xml', notes: ['runs `mvn test` on Java 21; Surefire writes the JUnit XML', 'change `java-version` if the project needs another JDK'] };
  if (r.has('build.gradle') || r.has('build.gradle.kts')) return { stack: 'Java (Gradle)', framework: 'gradle', setup: java, install: [], test: { run: `${r.has('gradlew') ? './gradlew' : 'gradle'} test` }, results: '**/test-results/**/TEST-*.xml', notes: ['runs `gradle test` on Java 21; Gradle writes the JUnit XML', 'change `java-version` if the project needs another JDK'] };
  if (files.root.some((f) => /\.(sln|slnx|csproj|fsproj)$/.test(f))) {
    const setup = [`- uses: ${V.dotnet}`, '  with:', ...(r.has('global.json') ? ['    global-json-file: global.json'] : ["    dotnet-version: '10.0.x'"])];
    return { stack: '.NET', framework: 'dotnet', setup, install: [], test: { run: 'dotnet test --logger trx --results-directory reports' }, results: 'reports/**/*.trx', notes: ['runs `dotnet test` with the TRX logger'] };
  }
  if (r.has('Cargo.toml')) return 'Rust projects are not set up automatically yet (Flakeprint needs JUnit XML, e.g. from cargo-nextest)';
  return 'Flakeprint could not tell how this repository runs its tests (no package.json, pyproject.toml, go.mod, pom.xml, build.gradle or .NET project at the root)';
}

/**
 * A new workflow that runs the tests and then Flakeprint, for repositories whose workflows don't run
 * tests yet. Only root files are used; the result is parsed and checked before it is offered.
 */
export function planNewWorkflow(files: ProjectFiles): NewWorkflowPlan {
  const s = detect(files);
  if (typeof s === 'string') return { ok: false, reason: s };
  const step = (lines: string[]) => lines.map((l) => `      ${l}`);
  const run = (cmds: string[]) => (cmds.length === 1 ? [`  run: ${cmds[0]}`] : ['  run: |', ...cmds.map((c) => `    ${c}`)]);
  const lines = [
    '# Added by Setup Flakeprint: runs the tests, then records them with Flakeprint.',
    'name: tests',
    'on:',
    '  push:',
    `    branches: [${q(files.defaultBranch)}]`,
    '  pull_request:',
    '  workflow_dispatch:',
    'permissions:',
    '  contents: write   # Flakeprint history on the flakeprint-data branch',
    '  actions: read     # exact job links',
    '  pull-requests: write   # sticky PR comment',
    'jobs:',
    '  test:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    ...step([`- uses: ${V.checkout}`]),
    ...step(s.setup),
    ...(s.install.length ? step(['- name: Install dependencies', ...run(s.install)]) : []),
    ...step(['- id: tests', '  name: Run tests', ...(s.test.env ? ['  env:', ...Object.entries(s.test.env).map(([k, v]) => `    ${k}: ${q(v)}`)] : []), ...run(['mkdir -p reports', s.test.run])]),
    ...step(['- name: Flakeprint', `  uses: ${ACTION_REF}`, '  if: ${{ !cancelled() }}', '  with:', `    results: "${s.results}"`, '    test-outcome: ${{ steps.tests.outcome }}']),
    '',
  ];
  const content = lines.join('\n');
  try {
    const doc = parse(content) as { jobs: { test: { steps: Array<Record<string, unknown>> } } };
    const steps = doc.jobs.test.steps;
    const scan = scanWorkflow(NEW_WORKFLOW_PATH, content);
    if (steps.at(-1)?.uses !== ACTION_REF || steps.at(-2)?.id !== 'tests' || !scan.usesFlakeprint) throw new Error('step check failed');
  } catch (e) {
    return { ok: false, reason: `the generated workflow did not pass the safety check (${(e as Error).message})` };
  }
  return { ok: true, content, stack: s.stack, framework: s.framework, results: s.results, notes: s.notes };
}
