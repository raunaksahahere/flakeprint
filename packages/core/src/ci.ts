/** CI provider detection, so the CLI can record history from any CI (GitHub Actions stays the main path). */
export type CiProvider = 'github' | 'gitlab' | 'jenkins' | 'circleci' | 'buildkite' | 'azure' | 'bitbucket' | 'local';

export interface CiContext {
  provider: CiProvider;
  repo: string;
  sha: string;
  ref: string;
  runId: string;
  runAttempt: number;
  job: string;
  workflow: string;
  event: string;
  prNumber?: number;
  os: string;
  arch: string;
  links: { run: string; attempt: string; job?: string };
}

type Env = Record<string, string | undefined>;
const num = (v: string | undefined, d = 1) => (v && /^\d+$/.test(v) ? Number(v) : d);
/** Numeric run IDs are required by the shard format; hash anything else into a stable number. */
export function numericId(v: string | undefined): string {
  if (!v) return String(Date.now());
  if (/^\d{1,19}$/.test(v)) return v;
  let h = 0n;
  for (const c of v) h = (h * 131n + BigInt(c.codePointAt(0)!)) % 9_007_199_254_740_991n;
  return String(h);
}

export function detectCi(env: Env, local: { sha?: string; ref?: string; repo?: string } = {}): CiContext {
  const os = process.platform === 'win32' ? 'Windows' : process.platform === 'darwin' ? 'macOS' : 'Linux';
  const arch = process.arch === 'x64' ? 'X64' : process.arch === 'arm64' ? 'ARM64' : process.arch.toUpperCase();
  const base = { os, arch };
  if (env.GITHUB_ACTIONS === 'true') {
    const run = `${env.GITHUB_SERVER_URL ?? 'https://github.com'}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`;
    return { provider: 'github', repo: env.GITHUB_REPOSITORY ?? '', sha: env.GITHUB_SHA ?? '', ref: env.GITHUB_REF ?? '', runId: env.GITHUB_RUN_ID ?? '0', runAttempt: num(env.GITHUB_RUN_ATTEMPT), job: env.GITHUB_JOB ?? 'job', workflow: (env.GITHUB_WORKFLOW_REF ?? env.GITHUB_WORKFLOW ?? '').replace(/@.*$/, '').split('/').slice(2).join('/') || (env.GITHUB_WORKFLOW ?? 'workflow'), event: env.GITHUB_EVENT_NAME ?? 'push', ...base, links: { run, attempt: `${run}/attempts/${num(env.GITHUB_RUN_ATTEMPT)}` } };
  }
  if (env.GITLAB_CI === 'true') {
    const pipeline = env.CI_PIPELINE_URL ?? '';
    return { provider: 'gitlab', repo: env.CI_PROJECT_PATH ?? '', sha: env.CI_COMMIT_SHA ?? '', ref: `refs/heads/${env.CI_COMMIT_REF_NAME ?? ''}`, runId: numericId(env.CI_PIPELINE_ID), runAttempt: 1, job: env.CI_JOB_NAME ?? 'job', workflow: '.gitlab-ci.yml', event: env.CI_PIPELINE_SOURCE ?? 'push', ...(env.CI_MERGE_REQUEST_IID ? { prNumber: num(env.CI_MERGE_REQUEST_IID) } : {}), ...base, links: { run: pipeline, attempt: env.CI_JOB_URL ?? pipeline, ...(env.CI_JOB_URL ? { job: env.CI_JOB_URL } : {}) } };
  }
  if (env.CIRCLECI === 'true') {
    return { provider: 'circleci', repo: `${env.CIRCLE_PROJECT_USERNAME}/${env.CIRCLE_PROJECT_REPONAME}`, sha: env.CIRCLE_SHA1 ?? '', ref: `refs/heads/${env.CIRCLE_BRANCH ?? ''}`, runId: numericId(env.CIRCLE_WORKFLOW_ID), runAttempt: 1, job: env.CIRCLE_JOB ?? 'job', workflow: '.circleci/config.yml', event: 'push', ...(env.CIRCLE_PR_NUMBER ? { prNumber: num(env.CIRCLE_PR_NUMBER) } : {}), ...base, links: { run: env.CIRCLE_BUILD_URL ?? '', attempt: env.CIRCLE_BUILD_URL ?? '', ...(env.CIRCLE_BUILD_URL ? { job: env.CIRCLE_BUILD_URL } : {}) } };
  }
  if (env.BUILDKITE === 'true') {
    return { provider: 'buildkite', repo: (env.BUILDKITE_REPO ?? '').replace(/^.*[:/]([^/]+\/[^/]+?)(\.git)?$/, '$1'), sha: env.BUILDKITE_COMMIT ?? '', ref: `refs/heads/${env.BUILDKITE_BRANCH ?? ''}`, runId: numericId(env.BUILDKITE_BUILD_NUMBER), runAttempt: num(env.BUILDKITE_RETRY_COUNT, 0) + 1, job: env.BUILDKITE_LABEL ?? env.BUILDKITE_STEP_KEY ?? 'job', workflow: env.BUILDKITE_PIPELINE_SLUG ?? 'pipeline', event: env.BUILDKITE_SOURCE ?? 'push', ...(env.BUILDKITE_PULL_REQUEST && env.BUILDKITE_PULL_REQUEST !== 'false' ? { prNumber: num(env.BUILDKITE_PULL_REQUEST) } : {}), ...base, links: { run: env.BUILDKITE_BUILD_URL ?? '', attempt: env.BUILDKITE_BUILD_URL ?? '' } };
  }
  if (env.TF_BUILD === 'True') {
    const run = `${env.SYSTEM_COLLECTIONURI ?? ''}${env.SYSTEM_TEAMPROJECT ?? ''}/_build/results?buildId=${env.BUILD_BUILDID ?? ''}`;
    return { provider: 'azure', repo: env.BUILD_REPOSITORY_NAME ?? '', sha: env.BUILD_SOURCEVERSION ?? '', ref: env.BUILD_SOURCEBRANCH ?? '', runId: numericId(env.BUILD_BUILDID), runAttempt: num(env.SYSTEM_JOBATTEMPT), job: env.SYSTEM_JOBNAME ?? 'job', workflow: env.BUILD_DEFINITIONNAME ?? 'pipeline', event: env.BUILD_REASON ?? 'push', ...(env.SYSTEM_PULLREQUEST_PULLREQUESTNUMBER ? { prNumber: num(env.SYSTEM_PULLREQUEST_PULLREQUESTNUMBER) } : {}), ...base, links: { run, attempt: run } };
  }
  if (env.BITBUCKET_BUILD_NUMBER) {
    const run = `https://bitbucket.org/${env.BITBUCKET_REPO_FULL_NAME}/pipelines/results/${env.BITBUCKET_BUILD_NUMBER}`;
    return { provider: 'bitbucket', repo: env.BITBUCKET_REPO_FULL_NAME ?? '', sha: env.BITBUCKET_COMMIT ?? '', ref: `refs/heads/${env.BITBUCKET_BRANCH ?? ''}`, runId: numericId(env.BITBUCKET_BUILD_NUMBER), runAttempt: 1, job: env.BITBUCKET_STEP_UUID ? 'step' : 'job', workflow: 'bitbucket-pipelines.yml', event: 'push', ...(env.BITBUCKET_PR_ID ? { prNumber: num(env.BITBUCKET_PR_ID) } : {}), ...base, links: { run, attempt: run } };
  }
  if (env.JENKINS_URL) {
    return { provider: 'jenkins', repo: local.repo ?? env.JOB_NAME ?? '', sha: env.GIT_COMMIT ?? local.sha ?? '', ref: env.GIT_BRANCH ? `refs/heads/${env.GIT_BRANCH.replace(/^origin\//, '')}` : (local.ref ?? ''), runId: numericId(env.BUILD_NUMBER), runAttempt: 1, job: env.STAGE_NAME ?? env.JOB_BASE_NAME ?? 'job', workflow: env.JOB_NAME ?? 'Jenkinsfile', event: env.CHANGE_ID ? 'pull_request' : 'push', ...(env.CHANGE_ID ? { prNumber: num(env.CHANGE_ID) } : {}), ...base, links: { run: env.BUILD_URL ?? '', attempt: env.BUILD_URL ?? '' } };
  }
  const runId = String(Date.now());
  return { provider: 'local', repo: local.repo ?? 'local/repo', sha: local.sha ?? '0'.repeat(40), ref: local.ref ?? 'refs/heads/local', runId, runAttempt: 1, job: 'local', workflow: 'local', event: 'local', ...base, links: { run: `local://run/${runId}`, attempt: `local://run/${runId}/1` } };
}
