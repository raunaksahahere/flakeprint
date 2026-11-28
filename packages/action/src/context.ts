import { readFileSync } from 'node:fs';
import type { AttemptEnv, TestSettings, TestStepOutcome } from '@flakeprint/core';

export interface RunContext {
  serverUrl: string;
  apiUrl: string;
  repo: string;
  sha: string;
  ref: string;
  event: string;
  prNumber?: number;
  /** Pull request whose head repository differs from the base repository. */
  isForkPr: boolean;
  /** Head commit of the pull request (GITHUB_SHA is the merge commit on pull_request events). */
  headSha?: string;
  /** Base branch of a pull request or merge-queue group. */
  baseRef?: string;
  /** Pull request numbers in a merge-queue group (merge_group events). */
  mergeGroupPrs?: number[];
  runId: string;
  runAttempt: number;
  runNumber?: number;
  workflowFile: string;
  job: string;
  os: string;
  arch: string;
  runnerName?: string;
  workspace: string;
  temp: string;
}

function env(name: string, fallback?: string): string {
  const v = process.env[name];
  if (v === undefined || v === '') {
    if (fallback !== undefined) return fallback;
    throw new Error(`${name} is not set — Flakeprint must run inside GitHub Actions`);
  }
  return v;
}

export function readContext(): RunContext {
  const repo = env('GITHUB_REPOSITORY');
  const workflowRef = env('GITHUB_WORKFLOW_REF', '');
  // "owner/repo/.github/workflows/ci.yml@refs/heads/main" → ".github/workflows/ci.yml"
  const workflowFile = workflowRef.replace(/@.*$/, '').split('/').slice(2).join('/') || env('GITHUB_WORKFLOW', 'unknown-workflow');
  const event = env('GITHUB_EVENT_NAME', 'unknown');
  let prNumber: number | undefined;
  let isForkPr = false;
  let headSha: string | undefined;
  let baseRef: string | undefined;
  let mergeGroupPrs: number[] | undefined;
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (eventPath) {
    try {
      const payload = JSON.parse(readFileSync(eventPath, 'utf8')) as {
        pull_request?: { number?: number; head?: { sha?: string; repo?: { full_name?: string } | null }; base?: { ref?: string } };
        merge_group?: { head_sha?: string; base_ref?: string; head_ref?: string };
      };
      if (payload.pull_request) {
        prNumber = payload.pull_request.number;
        const head = payload.pull_request.head?.repo?.full_name;
        isForkPr = !head || head.toLowerCase() !== repo.toLowerCase();
        headSha = payload.pull_request.head?.sha;
        baseRef = payload.pull_request.base?.ref;
      }
      if (payload.merge_group) {
        baseRef = payload.merge_group.base_ref?.replace(/^refs\/heads\//, '');
        // gh-readonly-queue/main/pr-123-<sha> → [123]
        mergeGroupPrs = [...(payload.merge_group.head_ref ?? '').matchAll(/pr-(\d+)-/g)].map((m) => Number(m[1]));
      }
    } catch {
      // Unreadable event payload: treat as non-PR.
    }
  }
  const ctx: RunContext = {
    serverUrl: env('GITHUB_SERVER_URL', 'https://github.com').replace(/\/+$/, ''),
    apiUrl: env('GITHUB_API_URL', 'https://api.github.com').replace(/\/+$/, ''),
    repo,
    sha: env('GITHUB_SHA'),
    ref: env('GITHUB_REF', ''),
    event,
    isForkPr,
    runId: env('GITHUB_RUN_ID'),
    runAttempt: Number(env('GITHUB_RUN_ATTEMPT', '1')),
    workflowFile,
    job: env('GITHUB_JOB'),
    os: env('RUNNER_OS', process.platform),
    arch: env('RUNNER_ARCH', process.arch),
    workspace: env('GITHUB_WORKSPACE', process.cwd()),
    temp: env('RUNNER_TEMP', '/tmp'),
  };
  if (prNumber !== undefined) ctx.prNumber = prNumber;
  if (headSha) ctx.headSha = headSha;
  if (baseRef) ctx.baseRef = baseRef;
  if (mergeGroupPrs?.length) ctx.mergeGroupPrs = mergeGroupPrs;
  const runNumber = process.env.GITHUB_RUN_NUMBER;
  if (runNumber) ctx.runNumber = Number(runNumber);
  if (process.env.RUNNER_NAME) ctx.runnerName = process.env.RUNNER_NAME;
  return ctx;
}

export function buildSettings(ctx: RunContext, matrixInput: string, extra: string): TestSettings {
  const s: TestSettings = { workflow: ctx.workflowFile, job: ctx.job, os: ctx.os, arch: ctx.arch };
  const m = matrixInput.trim();
  if (m && m !== 'null' && m !== '{}') {
    try {
      s.matrix = JSON.parse(m);
    } catch {
      s.matrix = m;
    }
  }
  if (extra.trim()) s.extra = extra.trim();
  return s;
}

export function parseTestOutcome(v: string): TestStepOutcome {
  const s = v.trim().toLowerCase();
  return s === 'success' || s === 'failure' || s === 'cancelled' || s === 'skipped' ? s : 'unknown';
}

export function runLinks(ctx: RunContext) {
  const run = `${ctx.serverUrl}/${ctx.repo}/actions/runs/${ctx.runId}`;
  return { run, attempt: `${run}/attempts/${ctx.runAttempt}` };
}

/**
 * Best effort: resolve this job's HTML URL (needs `actions: read`). Matches the in-progress job of
 * this run attempt that is running on this runner. Returns undefined on any problem.
 */
export async function resolveJobUrl(ctx: RunContext, token: string, log: (m: string) => void): Promise<string | undefined> {
  if (!token || !ctx.runnerName) return undefined;
  const url = `${ctx.apiUrl}/repos/${ctx.repo}/actions/runs/${ctx.runId}/attempts/${ctx.runAttempt}/jobs?per_page=100`;
  try {
    const res = await fetch(url, {
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'flakeprint-action' },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      log(`job link lookup skipped: GitHub API returned ${res.status} (grant "actions: read" for exact job links)`);
      return undefined;
    }
    const body = (await res.json()) as { jobs?: Array<{ html_url?: string; runner_name?: string | null; status?: string }> };
    const job = body.jobs?.find((j) => j.runner_name === ctx.runnerName && j.status === 'in_progress');
    return job?.html_url ?? undefined;
  } catch (e) {
    log(`job link lookup skipped: ${(e as Error).message}`);
    return undefined;
  }
}

const LOCKFILES = ['pnpm-lock.yaml', 'package-lock.json', 'yarn.lock', 'bun.lock', 'poetry.lock', 'uv.lock', 'Pipfile.lock', 'requirements.txt', 'go.sum', 'Cargo.lock', 'Gemfile.lock', 'composer.lock', 'gradle.lockfile', 'pom.xml'];

/** Environment facts used for breakdowns (never for matching). */
export function readEnv(ctx: RunContext, hash: (s: Buffer[]) => string): AttemptEnv {
  const env: AttemptEnv = {};
  const headRef = process.env.GITHUB_HEAD_REF;
  env.branch = headRef || ctx.ref.replace(/^refs\/(heads|tags)\//, '');
  if (ctx.baseRef) env.baseRef = ctx.baseRef;
  if (ctx.runnerName) env.runnerName = ctx.runnerName;
  if (process.env.ImageOS) env.runnerImage = `${process.env.ImageOS}${process.env.ImageVersion ? '/' + process.env.ImageVersion : ''}`;
  if (process.env.RUNNER_ENVIRONMENT) env.runnerEnvironment = process.env.RUNNER_ENVIRONMENT;
  const found: string[] = [];
  const bufs: Buffer[] = [];
  for (const f of LOCKFILES) {
    try {
      bufs.push(readFileSync(`${ctx.workspace}/${f}`));
      found.push(f);
    } catch {
      // not present
    }
  }
  if (found.length) {
    env.lockfiles = found;
    env.depsHash = hash(bufs);
  }
  env.toolVersions = { node: process.versions.node };
  return env;
}
