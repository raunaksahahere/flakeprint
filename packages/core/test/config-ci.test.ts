import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, detectCi, numericId, parseConfig, renderConfigDocs } from '../src/index.ts';

describe('config', () => {
  it('defaults, overrides and errors', () => {
    expect(parseConfig(undefined).config).toEqual(DEFAULT_CONFIG);
    const { config, errors } = parseConfig('thresholds:\n  brokenMinRuns: 3\nretries:\n  enabled: true\nbogus: 1\nevidence:\n  quarantineMinFlipCommits: 1\nprivacy:\n  redactPatterns: ["("]\n');
    expect(config.thresholds.brokenMinRuns).toBe(3);
    expect(config.thresholds.recoveryRuns).toBe(5);
    expect(config.retries.enabled).toBe(true);
    expect(config.evidence.quarantineMinFlipCommits).toBe(2);
    expect(errors.join('\n')).toMatch(/unknown setting bogus/);
    expect(errors.join('\n')).toMatch(/never quarantine on a single failure/);
    expect(errors.join('\n')).toMatch(/invalid regex/);
    expect(parseConfig('thresholds: 5').errors[0]).toMatch(/must be a mapping/);
  });
  it('documents every setting', () => {
    const md = renderConfigDocs();
    expect(md).toContain('`thresholds.brokenMinRuns` | `2`');
    expect(md.match(/^\| `/gm)!.length).toBeGreaterThan(20);
    expect(md).not.toMatch(/\| \|$/m); // no undocumented settings
  });
});

describe('CI providers', () => {
  it.each([
    [{ GITLAB_CI: 'true', CI_PROJECT_PATH: 'g/p', CI_COMMIT_SHA: 'a'.repeat(40), CI_COMMIT_REF_NAME: 'main', CI_PIPELINE_ID: '77', CI_JOB_NAME: 'test', CI_JOB_URL: 'https://gl/job/1', CI_MERGE_REQUEST_IID: '5' }, 'gitlab', 'g/p', '77', 5],
    [{ CIRCLECI: 'true', CIRCLE_PROJECT_USERNAME: 'o', CIRCLE_PROJECT_REPONAME: 'r', CIRCLE_SHA1: 'b'.repeat(40), CIRCLE_BRANCH: 'main', CIRCLE_WORKFLOW_ID: 'abc-def', CIRCLE_JOB: 'test' }, 'circleci', 'o/r', numericId('abc-def'), undefined],
    [{ BUILDKITE: 'true', BUILDKITE_REPO: 'git@github.com:o/r.git', BUILDKITE_COMMIT: 'c'.repeat(40), BUILDKITE_BRANCH: 'main', BUILDKITE_BUILD_NUMBER: '12', BUILDKITE_RETRY_COUNT: '1', BUILDKITE_PULL_REQUEST: 'false' }, 'buildkite', 'o/r', '12', undefined],
    [{ TF_BUILD: 'True', BUILD_REPOSITORY_NAME: 'o/r', BUILD_SOURCEVERSION: 'd'.repeat(40), BUILD_SOURCEBRANCH: 'refs/heads/main', BUILD_BUILDID: '9', SYSTEM_JOBATTEMPT: '2' }, 'azure', 'o/r', '9', undefined],
    [{ BITBUCKET_BUILD_NUMBER: '3', BITBUCKET_REPO_FULL_NAME: 'o/r', BITBUCKET_COMMIT: 'e'.repeat(40), BITBUCKET_BRANCH: 'main', BITBUCKET_PR_ID: '8' }, 'bitbucket', 'o/r', '3', 8],
    [{ JENKINS_URL: 'https://j', JOB_NAME: 'shop', GIT_COMMIT: 'f'.repeat(40), GIT_BRANCH: 'origin/main', BUILD_NUMBER: '41', CHANGE_ID: '6' }, 'jenkins', 'shop', '41', 6],
  ] as const)('%#', (env, provider, repo, runId, pr) => {
    const c = detectCi(env as Record<string, string>);
    expect(c.provider).toBe(provider);
    expect(c.repo).toBe(repo);
    expect(c.runId).toBe(runId);
    expect(c.prNumber).toBe(pr);
    expect(c.sha).toMatch(/^[a-f]{40}$/);
  });
  it('buildkite retry count is the attempt', () => expect(detectCi({ BUILDKITE: 'true', BUILDKITE_RETRY_COUNT: '2' }).runAttempt).toBe(3));
  it('local fallback', () => expect(detectCi({}, { sha: '1'.repeat(40), repo: 'me/x' })).toMatchObject({ provider: 'local', repo: 'me/x' }));
});
