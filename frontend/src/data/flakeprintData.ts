export type FlakeState =
  | 'confirmed-flaky'
  | 'suspected-flaky'
  | 'new-failure'
  | 'broken'
  | 'recovering';

export interface StateRuleSpec {
  id: FlakeState;
  label: string;
  rule: string;
  sampleTest: {
    name: string;
    file: string;
    pattern: string;
    confidence: 'high' | 'medium';
    settingsKey: string;
    fingerprint: string;
    explanation: string;
    evidence: Array<{
      outcome: 'FAIL' | 'PASS';
      runId: string;
      runAttempt: number;
      relation: 'retry' | 'independent' | 'prior-commit';
      sha: string;
      fingerprint: string;
    }>;
  };
}

export interface ProjectSummary {
  id: string;
  name: string;
  suite: string;
  branch: string;
  healthyRate: number;
  confirmedFlaky: number;
  suspectedFlaky: number;
  broken: number;
  shards: number;
  lastRun: string;
  accent: 'white' | 'lime' | 'crimson';
}

export const PROJECTS: ProjectSummary[] = [
  {
    id: 'flakeprint',
    name: 'flakeprint',
    suite: 'ci.yml · suite=core (dogfood)',
    branch: 'flakeprint-data',
    healthyRate: 96,
    confirmedFlaky: 1,
    suspectedFlaky: 1,
    broken: 0,
    shards: 9,
    lastRun: 'Sample · Run #14029184',
    accent: 'lime',
  },
  {
    id: 'flakeprint-demo',
    name: 'flakeprint-demo',
    suite: 'flakeprint-demo.yml · node-24',
    branch: 'flakeprint-data',
    healthyRate: 89,
    confirmedFlaky: 1,
    suspectedFlaky: 0,
    broken: 1,
    shards: 6,
    lastRun: 'Sample · Run #46120747',
    accent: 'white',
  },
  {
    id: 'api-gateway',
    name: 'api-gateway',
    suite: 'ci.yml · integration',
    branch: 'flakeprint-data',
    healthyRate: 84,
    confirmedFlaky: 2,
    suspectedFlaky: 1,
    broken: 1,
    shards: 14,
    lastRun: 'Sample · Run #14028910',
    accent: 'crimson',
  },
  {
    id: 'cli-stress-suite',
    name: 'cli-stress-suite',
    suite: 'stress.yml · node:24-alpine',
    branch: 'flakeprint-data',
    healthyRate: 92,
    confirmedFlaky: 0,
    suspectedFlaky: 1,
    broken: 0,
    shards: 8,
    lastRun: 'Sample · Run #14028401',
    accent: 'white',
  },
];

export const STATE_SPECS: StateRuleSpec[] = [
  {
    id: 'confirmed-flaky',
    label: 'Confirmed flaky',
    rule: 'Failed and passed in separate attempts or runs on the same commit and settings (FAIL -> PASS, PASS -> FAIL).',
    sampleTest: {
      name: 'demo/test/checkout.test.ts > retries payment token refresh',
      file: 'demo/test/checkout.test.ts',
      pattern: 'retries payment token refresh',
      confidence: 'high',
      settingsKey: 'ci.yml | test | ubuntu-latest | x64 | node-24',
      fingerprint: 'fp_9a4c2e1b',
      explanation:
        'Sample scenario: failed on attempt #1 and passed on retry attempt #2 on the exact same commit and test settings.',
      evidence: [
        {
          outcome: 'FAIL',
          runId: '14029184',
          runAttempt: 1,
          relation: 'retry',
          sha: 'a84f91c',
          fingerprint: 'fp_9a4c2e1b',
        },
        {
          outcome: 'PASS',
          runId: '14029184',
          runAttempt: 2,
          relation: 'retry',
          sha: 'a84f91c',
          fingerprint: '—',
        },
      ],
    },
  },
  {
    id: 'suspected-flaky',
    label: 'Suspected flaky',
    rule: 'Passed only after the test framework re-ran it inside one attempt (for example Surefire flakyFailure).',
    sampleTest: {
      name: 'com.example.SessionStoreTest#evictsExpiredKeys',
      file: 'src/test/java/com/example/SessionStoreTest.java',
      pattern: 'evictsExpiredKeys',
      confidence: 'medium',
      settingsKey: 'maven.yml | verify | ubuntu-latest | x64 | suite=integration',
      fingerprint: 'fp_3d81b04a',
      explanation:
        'Sample scenario: test runner reported an internal retry inside attempt #1 before passing; no separate workflow attempt flip yet.',
      evidence: [
        {
          outcome: 'PASS',
          runId: '14029210',
          runAttempt: 1,
          relation: 'independent',
          sha: 'a84f91c',
          fingerprint: 'fp_3d81b04a',
        },
      ],
    },
  },
  {
    id: 'new-failure',
    label: 'New failure',
    rule: 'Failed once with no same-commit evidence of flakiness. A first failure is never called flaky.',
    sampleTest: {
      name: 'packages/core/test/parser.test.ts > parses empty testsuite',
      file: 'packages/core/test/parser.test.ts',
      pattern: 'parses empty testsuite',
      confidence: 'medium',
      settingsKey: 'ci.yml | unit | ubuntu-latest | x64 | suite=unit',
      fingerprint: 'fp_77e1c209',
      explanation:
        'Sample scenario: single failure recorded on this commit with no prior or retried pass. Held as a new failure until re-run.',
      evidence: [
        {
          outcome: 'FAIL',
          runId: '14029305',
          runAttempt: 1,
          relation: 'independent',
          sha: 'a84f91c',
          fingerprint: 'fp_77e1c209',
        },
      ],
    },
  },
  {
    id: 'broken',
    label: 'Broken',
    rule: 'Failed in every execution: at least broken-min-runs (default 2) consecutive failures with no pass between them.',
    sampleTest: {
      name: 'apps/web/test/auth.test.ts > rejects expired state cookie',
      file: 'apps/web/test/auth.test.ts',
      pattern: 'rejects expired state cookie',
      confidence: 'high',
      settingsKey: 'ci.yml | acceptance | ubuntu-latest | x64 | node-24',
      fingerprint: 'fp_51f0a88d',
      explanation:
        'Sample scenario: failed across 3 consecutive runs with identical error fingerprint and zero passes in between.',
      evidence: [
        {
          outcome: 'FAIL',
          runId: '14029412',
          runAttempt: 1,
          relation: 'independent',
          sha: 'a84f91c',
          fingerprint: 'fp_51f0a88d',
        },
        {
          outcome: 'FAIL',
          runId: '14028990',
          runAttempt: 1,
          relation: 'prior-commit',
          sha: '91c02de',
          fingerprint: 'fp_51f0a88d',
        },
        {
          outcome: 'FAIL',
          runId: '14028401',
          runAttempt: 1,
          relation: 'prior-commit',
          sha: '6b12f04',
          fingerprint: 'fp_51f0a88d',
        },
      ],
    },
  },
  {
    id: 'recovering',
    label: 'Recovering',
    rule: 'Passes now, but failed on earlier commits and has fewer than recovery-runs (default 5) consecutive passes.',
    sampleTest: {
      name: 'packages/action/test/shard.test.ts > retries concurrent push',
      file: 'packages/action/test/shard.test.ts',
      pattern: 'retries concurrent push',
      confidence: 'medium',
      settingsKey: 'ci.yml | e2e | ubuntu-latest | x64 | node-24',
      fingerprint: '—',
      explanation:
        'Sample scenario: 2 consecutive passes recorded after an earlier failure; needs 5 consecutive passes to return to healthy.',
      evidence: [
        {
          outcome: 'PASS',
          runId: '14029500',
          runAttempt: 1,
          relation: 'independent',
          sha: 'a84f91c',
          fingerprint: '—',
        },
        {
          outcome: 'PASS',
          runId: '14029100',
          runAttempt: 1,
          relation: 'prior-commit',
          sha: '91c02de',
          fingerprint: '—',
        },
        {
          outcome: 'FAIL',
          runId: '14028500',
          runAttempt: 1,
          relation: 'prior-commit',
          sha: '6b12f04',
          fingerprint: 'fp_19c4d77e',
        },
      ],
    },
  },
];

export interface ActionInputSpec {
  name: string;
  defaultVal: string;
  purpose: string;
}

export const ACTION_INPUTS: ActionInputSpec[] = [
  { name: 'results', defaultVal: '**/junit*.xml, **/TEST-*.xml', purpose: 'Glob(s) of JUnit XML reports, one per line' },
  { name: 'mode', defaultVal: 'both', purpose: 'record, analyze, or both' },
  { name: 'test-outcome', defaultVal: '—', purpose: 'steps.<id>.outcome; fails the Flakeprint step when set to failure' },
  { name: 'matrix', defaultVal: '—', purpose: 'toJSON(matrix), so each matrix leg is compared only with itself' },
  { name: 'settings', defaultVal: '—', purpose: 'Extra settings that must match, e.g. suite=unit' },
  { name: 'data-branch', defaultVal: 'flakeprint-data', purpose: 'Branch that stores gzip NDJSON history shards' },
  { name: 'dry-run', defaultVal: 'false', purpose: 'Analyze without writing shards to the data branch' },
  { name: 'fail-on-test-failure', defaultVal: 'true', purpose: 'Fail this step when test-outcome is failure' },
  { name: 'fail-on-error', defaultVal: 'false', purpose: 'Fail if Flakeprint itself cannot record (warns by default)' },
  { name: 'broken-min-runs', defaultVal: '2', purpose: 'Consecutive failures needed to call a test broken' },
  { name: 'recovery-runs', defaultVal: '5', purpose: 'Consecutive passes needed after a failure to call a test healthy' },
  { name: 'history-limit', defaultVal: '200', purpose: 'Shards from other commits loaded for context' },
  { name: 'max-push-attempts', defaultVal: '6', purpose: 'Retries when concurrent jobs race to push shards' },
  { name: 'report-path', defaultVal: '$RUNNER_TEMP/flakeprint-report.json', purpose: 'Path where the JSON report is written' },
];
