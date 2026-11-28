/** Setup wizard logic: inspect workflow files, suggest the Flakeprint step, and diagnose problems. */

export interface WorkflowScan {
  path: string;
  usesFlakeprint: boolean;
  jobs: Array<{ id: string; testStep?: { name: string; id?: string; run: string }; framework?: string; reportGlob?: string; hasMatrix: boolean; flakeprintStep: boolean }>;
  permissions: { contents?: string; actions?: string; pullRequests?: string; statuses?: string };
  problems: string[];
}

const FRAMEWORKS: Array<{ name: string; test: RegExp; reports: string; hint: string }> = [
  { name: 'pytest', test: /\bpytest\b/, reports: '**/junit*.xml', hint: 'add `--junitxml=reports/junit.xml` to the pytest command' },
  { name: 'vitest', test: /\bvitest\b/, reports: 'reports/junit*.xml', hint: 'add `--reporter=default --reporter=junit --outputFile.junit=reports/junit.xml`' },
  { name: 'jest', test: /\bjest\b/, reports: '**/junit*.xml', hint: 'install `jest-junit` and add `--reporters=default --reporters=jest-junit`' },
  { name: 'go', test: /\bgo test\b|gotestsum/, reports: '**/junit*.xml', hint: 'use `gotestsum --junitfile reports/junit.xml` or pipe `go test -json` (Flakeprint also reads `go test -json` output)' },
  { name: 'maven', test: /\bmvn\b|mvnw/, reports: '**/surefire-reports/TEST-*.xml', hint: 'Surefire writes `target/surefire-reports/TEST-*.xml` by default' },
  { name: 'gradle', test: /\bgradle\b|gradlew/, reports: '**/test-results/**/TEST-*.xml', hint: 'Gradle writes `build/test-results/test/TEST-*.xml` by default' },
  { name: 'playwright', test: /\bplaywright\b/, reports: '**/junit*.xml', hint: 'set `PLAYWRIGHT_JUNIT_OUTPUT_NAME=reports/junit.xml` and `--reporter=junit`' },
  { name: 'dotnet', test: /\bdotnet test\b/, reports: '**/*.trx', hint: 'add `--logger trx` (Flakeprint reads TRX)' },
  { name: 'rspec', test: /\brspec\b/, reports: '**/junit*.xml', hint: 'use `rspec_junit_formatter`' },
  { name: 'node', test: /node --test\b/, reports: 'reports/junit*.xml', hint: 'add `--test-reporter=junit --test-reporter-destination=reports/junit.xml`' },
  { name: 'npm', test: /\b(npm|pnpm|yarn|bun)( run)? test\b/, reports: '**/junit*.xml', hint: 'make the test script write JUnit XML' },
];

/** Very small YAML reader for workflow files: enough to find jobs, steps and permissions without a dependency. */
function lines(text: string) {
  return text.split(/\r?\n/).map((raw) => ({ raw, indent: raw.search(/\S/), text: raw.trim() }));
}

export function scanWorkflow(path: string, text: string): WorkflowScan {
  const scan: WorkflowScan = { path, usesFlakeprint: /uses:\s*['"]?[\w.-]+\/flakeprint@|uses:\s*\.\/?\s*$/m.test(text) || /flakeprint@v\d/.test(text), jobs: [], permissions: {}, problems: [] };
  const L = lines(text);
  const perm = (k: string) => new RegExp(`^${k}:\\s*(\\w+)`).exec(L.find((l) => new RegExp(`^${k}:`).test(l.text))?.text ?? '')?.[1];
  const c = perm('contents');
  const a = perm('actions');
  const pr = perm('pull-requests');
  const st = perm('statuses');
  if (c) scan.permissions.contents = c;
  if (a) scan.permissions.actions = a;
  if (pr) scan.permissions.pullRequests = pr;
  if (st) scan.permissions.statuses = st;
  const jobsIdx = L.findIndex((l) => l.indent === 0 && l.text === 'jobs:');
  if (jobsIdx < 0) {
    scan.problems.push('no jobs found');
    return scan;
  }
  const jobIndent = L.slice(jobsIdx + 1).find((l) => l.indent > 0 && l.text && !l.text.startsWith('#'))?.indent ?? 2;
  let cur: WorkflowScan['jobs'][number] | undefined;
  let lastStep: { name: string; id?: string; run: string } | undefined;
  for (let i = jobsIdx + 1; i < L.length; i++) {
    const l = L[i]!;
    if (!l.text || l.text.startsWith('#')) continue;
    if (l.indent === 0) break;
    if (l.indent === jobIndent && /^[\w-]+:\s*$/.test(l.text)) {
      cur = { id: l.text.slice(0, -1), hasMatrix: false, flakeprintStep: false };
      scan.jobs.push(cur);
      continue;
    }
    if (!cur) continue;
    if (/^matrix:/.test(l.text)) cur.hasMatrix = true;
    if (/^- /.test(l.text)) lastStep = { name: '', run: '' };
    const step = lastStep;
    if (!step) continue;
    let m: RegExpExecArray | null;
    if ((m = /^-?\s*name:\s*(.+)$/.exec(l.text))) step.name = m[1]!.replace(/^['"]|['"]$/g, '');
    if ((m = /^-?\s*id:\s*([\w-]+)/.exec(l.text))) step.id = m[1]!;
    if ((m = /^-?\s*uses:\s*(.+)$/.exec(l.text)) && /flakeprint/.test(m[1]!)) cur.flakeprintStep = true;
    if ((m = /^-?\s*run:\s*(.*)$/.exec(l.text))) {
      let run = m[1]!;
      if (run === '|' || run === '>' || run === '|-' || run === '>-') {
        const block: string[] = [];
        for (let j = i + 1; j < L.length && (L[j]!.indent > l.indent || !L[j]!.text); j++) block.push(L[j]!.text);
        run = block.join('\n');
      }
      step.run = run;
      const fw = FRAMEWORKS.find((f) => f.test.test(run));
      if (fw && !cur.testStep) {
        cur.testStep = { ...step };
        cur.framework = fw.name;
        cur.reportGlob = fw.reports;
      }
    }
  }
  for (const j of scan.jobs) {
    if (j.flakeprintStep && j.testStep && !j.testStep.id) scan.problems.push(`job "${j.id}": give the test step an \`id:\` so \`test-outcome\` can be passed`);
    if (j.flakeprintStep && scan.permissions.contents && scan.permissions.contents !== 'write') scan.problems.push(`contents: ${scan.permissions.contents} — Flakeprint needs contents: write to record history (it will run read-only)`);
  }
  return scan;
}

export function frameworkHint(name: string | undefined): string | undefined {
  return FRAMEWORKS.find((f) => f.name === name)?.hint;
}

/** Copyable YAML for one job. */
export function suggestStep(job: WorkflowScan['jobs'][number] | undefined, opts: { prComment?: boolean; statusCheck?: 'off' | 'warn' | 'block' } = {}): string {
  const id = job?.testStep?.id ?? 'tests';
  const out = [
    'permissions:',
    '  contents: write   # history on the flakeprint-data branch',
    '  actions: read     # exact job links',
    ...(opts.prComment !== false ? ['  pull-requests: write   # sticky PR comment'] : []),
    ...(opts.statusCheck && opts.statusCheck !== 'off' ? ['  statuses: write  # flakeprint commit status'] : []),
    '',
    '# in the job, give the test step an id:',
    `      - id: ${id}`,
    `        run: ${job?.testStep?.run.split('\n')[0] ?? 'npm test'}`,
    '      - uses: raunaksahahere/flakeprint@v0',
    '        if: ${{ !cancelled() }}',
    '        with:',
    `          results: "${job?.reportGlob ?? '**/junit*.xml'}"`,
    `          test-outcome: \${{ steps.${id}.outcome }}`,
    ...(job?.hasMatrix ? ['          matrix: ${{ toJSON(matrix) }}'] : []),
    ...(opts.statusCheck && opts.statusCheck !== 'off' ? [`          status-check: ${opts.statusCheck}`] : []),
  ];
  return out.join('\n') + '\n';
}
