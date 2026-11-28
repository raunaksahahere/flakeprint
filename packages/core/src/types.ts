/** Outcome of a single test execution as reported by the framework. */
export type Outcome = 'passed' | 'failed' | 'error' | 'skipped';

/** A rerun reported *inside* one report by the framework (e.g. Maven Surefire `<flakyFailure>`). */
export interface InReportRerun {
  /** `flaky`: the test eventually passed; `rerun`: the rerun also failed. */
  kind: 'flaky' | 'rerun';
  outcome: 'failed' | 'error';
  message?: string;
  details?: string;
  type?: string;
}

/** A test case exactly as parsed from a JUnit XML document (before identity normalisation). */
export interface ParsedTestCase {
  /** Names of enclosing `<testsuite>` elements, outermost first. */
  suitePath: string[];
  /** `hostname` attribute of the closest suite, used by some reporters (Playwright) for the project name. */
  suiteHostname?: string;
  classname: string;
  name: string;
  file?: string;
  line?: number;
  durationMs: number;
  outcome: Outcome;
  message?: string;
  details?: string;
  failureType?: string;
  reruns: InReportRerun[];
  properties: Record<string, string>;
}

export interface ParsedReport {
  /** Path of the report file, relative to the workspace, if known. */
  source?: string;
  cases: ParsedTestCase[];
  /** Non-fatal problems (e.g. a testcase without a name). */
  warnings: string[];
}

/** A test result after identity normalisation, redaction and fingerprinting. This is what is stored. */
export interface TestResult {
  /** Human-readable stable identity: `<file>::<classname>::<name>`. */
  testId: string;
  /** Short hash of `testId` — safe to use in URLs and file names. */
  idHash: string;
  file: string;
  classname: string;
  name: string;
  suite: string;
  params?: string;
  outcome: Outcome;
  durationMs: number;
  timeout: boolean;
  fingerprint?: string;
  simhash?: string;
  failureKind?: FailureKind;
  /** Redacted and truncated. */
  message?: string;
  /** Redacted and truncated (first stack lines). */
  details?: string;
  reruns: Array<{ kind: InReportRerun['kind']; outcome: InReportRerun['outcome']; fingerprint: string }>;
  /** Source report file. */
  report?: string;
}

/** Heuristic label derived only from the error text. Never presented as a diagnosis. */
export type FailureKind = 'timeout' | 'network' | 'assertion' | 'resource' | 'crash' | 'unknown';

/** Everything that must be equal for two executions to count as "the same test settings". */
export interface TestSettings {
  /** Workflow file path, e.g. `.github/workflows/ci.yml` (no ref). */
  workflow: string;
  /** Job id (`GITHUB_JOB`). */
  job: string;
  /** Matrix values for the job, if any. */
  matrix?: unknown;
  os: string;
  arch: string;
  /** Free-form extra settings supplied by the user (e.g. "node=24 shard=1/3"). */
  extra?: string;
}

export type TestStepOutcome = 'success' | 'failure' | 'cancelled' | 'skipped' | 'unknown';

/** Metadata describing one recorded attempt of one job. Line 1 of every shard. */
export interface AttemptRecord {
  schema: 'flakeprint.attempt/v1';
  detectorVersion: string;
  repo: string;
  sha: string;
  ref: string;
  event: string;
  prNumber?: number;
  runId: string;
  runAttempt: number;
  runNumber?: number;
  workflow: string;
  job: string;
  /** Short hash identifying the job instance (job id + matrix), unique within one run attempt. */
  jobKey: string;
  settings: TestSettings;
  settingsKey: string;
  links: {
    /** Workflow run (latest attempt). */
    run: string;
    /** This exact run attempt. */
    attempt: string;
    /** This exact job, when it could be resolved through the API. */
    job?: string;
  };
  /** The real outcome of the test step, as passed to the action. */
  testOutcome: TestStepOutcome;
  recordedAt: string;
  counts: Counts;
  reports: string[];
  /** Environment facts used only for breakdowns and comparisons, never for matching. Optional (added in 0.2). */
  env?: AttemptEnv;
  /** Quarantine applied to this attempt (audit trail). Optional (added in 0.3). */
  quarantine?: {
    mode: 'off' | 'report' | 'enforce';
    /** Failing tests covered by an active entry. */
    covered: string[];
    /** Quarantined tests that failed with a different fingerprint. */
    fingerprintChanged: string[];
    /** The job's real test outcome, before quarantine. */
    originalOutcome: TestStepOutcome;
    /** Whether quarantine kept this step from failing. */
    suppressed: boolean;
  };
  /** Smart-retry accounting for this attempt (added in 0.3). */
  retry?: { retried: number; recovered: number; retryMs: number; skippedDeterministic: number };
}

export interface AttemptEnv {
  /** Branch name (from the ref, or the PR head branch). */
  branch?: string;
  /** PR / merge-queue base branch. */
  baseRef?: string;
  runnerName?: string;
  /** e.g. `ubuntu24/20261120.1` from ImageOS/ImageVersion. */
  runnerImage?: string;
  /** `github-hosted` or `self-hosted`. */
  runnerEnvironment?: string;
  /** Short hash of the lockfiles found in the workspace (dependency version proxy). */
  depsHash?: string;
  /** Lockfiles that went into depsHash. */
  lockfiles?: string[];
  /** Runtime versions seen by the Action, e.g. { node: '24.1.0' }. */
  toolVersions?: Record<string, string>;
}

export interface Counts {
  total: number;
  passed: number;
  failed: number;
  error: number;
  skipped: number;
}

export interface AttemptShard {
  attempt: AttemptRecord;
  results: TestResult[];
}

export type TestState =
  | 'healthy'
  | 'new-failure'
  | 'broken'
  | 'suspected-flaky'
  | 'confirmed-flaky'
  | 'recovering';

/** One execution of one test, with the exact links that prove it. */
export interface Evidence {
  runId: string;
  runAttempt: number;
  jobKey: string;
  sha: string;
  settingsKey: string;
  outcome: Outcome | 'missing';
  fingerprint?: string;
  message?: string;
  durationMs?: number;
  recordedAt: string;
  links: AttemptRecord['links'];
  /** `retry` = another attempt of the same workflow run; `independent` = a different workflow run. */
  relation: 'first' | 'retry' | 'independent';
  inReportReruns?: TestResult['reruns'];
}

export interface Finding {
  state: Exclude<TestState, 'healthy'>;
  testId: string;
  idHash: string;
  name: string;
  file: string;
  sha: string;
  settingsKey: string;
  /** e.g. `FAIL→PASS`, built from executions on the same commit and settings, in order. */
  pattern: string;
  confidence: 'high' | 'medium' | 'low';
  /** Plain-language statement of observed facts only. */
  explanation: string;
  evidence: Evidence[];
  fingerprints: string[];
  fingerprintChanged: boolean;
  /** Attempts (same commit + settings) whose report did not contain this test. */
  missingIn: Array<{ runId: string; runAttempt: number }>;
  /** Same commit, *different* settings — reported separately, never mixed into the verdict. */
  otherSettings: Array<{ settingsKey: string; outcomes: string }>;
  history: { priorFailures: number; priorPasses: number; consecutivePassesSinceFailure: number };
}

export interface FingerprintCluster {
  fingerprint: string;
  simhash?: string;
  failureKind?: FailureKind;
  sampleMessage?: string;
  occurrences: number;
  tests: string[];
  /** Other fingerprints whose SimHash is within the near-duplicate threshold. */
  nearDuplicates: string[];
}

export interface AnalysisReport {
  schema: 'flakeprint.report/v1';
  detectorVersion: string;
  repo: string;
  sha: string;
  generatedAt: string;
  options: ClassifyOptions;
  inputs: Array<Pick<AttemptRecord, 'runId' | 'runAttempt' | 'jobKey' | 'job' | 'settingsKey' | 'testOutcome' | 'counts' | 'links' | 'recordedAt'>>;
  counts: { tests: number; executions: number } & Record<TestState, number>;
  findings: Finding[];
  clusters: FingerprintCluster[];
}

export interface ClassifyOptions {
  /** Executions on the same commit + settings, all failing, needed to call a test broken. */
  brokenMinRuns: number;
  /** Consecutive passes (newer commits) required after a failure before a test is healthy again. */
  recoveryRuns: number;
  /** Max SimHash Hamming distance for two fingerprints to count as near-duplicates. */
  simhashThreshold: number;
}

export const DEFAULT_CLASSIFY_OPTIONS: ClassifyOptions = {
  brokenMinRuns: 2,
  recoveryRuns: 5,
  simhashThreshold: 6,
};
