import { frameworkHint, scanWorkflow } from '@flakeprint/core';
import { parse } from 'yaml';
import { ACTION_REF, NEW_WORKFLOW_PATH, planNewWorkflow } from './setupNew';
import type { ProjectFiles } from './setupNew';

/** Branch, marker and action reference used by the "Setup Flakeprint" button. */
export const SETUP_BRANCH = 'flakeprint/setup';
export const SETUP_MARKER = '<!-- flakeprint-setup -->';
export { ACTION_REF } from './setupNew';

/** Permissions the Flakeprint step needs: history, exact job links, the sticky PR comment. */
const NEEDED: Array<[key: string, value: 'write' | 'read']> = [
  ['contents', 'write'],
  ['actions', 'read'],
  ['pull-requests', 'write'],
];

export type SetupPlan =
  | { ok: true; path: string; job: string; stepId: string; reportGlob: string; framework: string | undefined; hint: string | undefined; content: string; changes: string[]; create?: boolean }
  | { ok: false; reason: string };

interface Line {
  raw: string;
  indent: number;
  text: string;
}

const sp = (n: number) => ' '.repeat(n);
const content = (l: Line | undefined) => !!l && l.indent >= 0 && !l.text.startsWith('#');

function runOf(L: Line[], from: number, to: number): string | undefined {
  for (let i = from; i < to; i++) {
    const m = /^-?\s*run:\s*(.*)$/.exec(L[i]!.text);
    if (!m) continue;
    let run = m[1]!;
    if (run === '|' || run === '>' || run === '|-' || run === '>-') {
      const block: string[] = [];
      for (let j = i + 1; j < L.length && (L[j]!.indent > L[i]!.indent || L[j]!.indent < 0); j++) block.push(L[j]!.text);
      run = block.join('\n');
    }
    return run;
  }
  return undefined;
}

/** `contents: write` beats `read` beats `none`. */
const enough = (have: string | undefined, need: 'read' | 'write') => have === 'write' || (need === 'read' && have === 'read');

/**
 * Plans the edit that adds Flakeprint to one workflow file: an `id:` on the test step (when it has
 * none), the Flakeprint step right after it, and the permissions it needs on that job only. The
 * file is edited line by line so comments and formatting stay; the result is parsed again and
 * checked before it is used. Returns a reason instead when the file cannot be edited safely.
 */
export function planWorkflow(path: string, text: string): SetupPlan {
  const scan = scanWorkflow(path, text);
  if (scan.usesFlakeprint) return { ok: false, reason: `${path} already uses Flakeprint` };
  const job = scan.jobs.find((j) => j.testStep && !j.flakeprintStep);
  if (!job?.testStep) return { ok: false, reason: `${path} has no step that runs tests` };
  try {
    parse(text);
  } catch {
    return { ok: false, reason: `${path} is not valid YAML` };
  }

  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const L: Line[] = text.split(/\r?\n/).map((raw) => ({ raw, indent: raw.trim() ? raw.search(/\S/) : -1, text: raw.trim() }));
  const jobsIdx = L.findIndex((l) => l.indent === 0 && l.text === 'jobs:');
  const jobIndent = L.slice(jobsIdx + 1).find(content)?.indent ?? -1;
  const header = L.findIndex((l, i) => i > jobsIdx && l.indent === jobIndent && l.text === `${job.id}:`);
  if (jobsIdx < 0 || jobIndent <= 0 || header < 0) return { ok: false, reason: `could not find job "${job.id}" in ${path}` };
  let jobEnd = L.length;
  for (let i = header + 1; i < L.length; i++) if (content(L[i]) && L[i]!.indent <= jobIndent) {
    jobEnd = i;
    break;
  }
  const keyIndent = L.slice(header + 1, jobEnd).find(content)?.indent ?? -1;
  const stepsIdx = L.findIndex((l, i) => i > header && i < jobEnd && l.indent === keyIndent && l.text === 'steps:');
  if (stepsIdx < 0) return { ok: false, reason: `job "${job.id}" in ${path} has no steps: list` };
  const firstItem = L.slice(stepsIdx + 1, jobEnd).find(content);
  if (!firstItem || !firstItem.text.startsWith('- ')) return { ok: false, reason: `the steps of job "${job.id}" use a layout Flakeprint cannot edit` };
  const itemIndent = firstItem.indent;
  let stepsEnd = jobEnd;
  for (let i = stepsIdx + 1; i < jobEnd; i++) {
    const l = L[i]!;
    if (content(l) && (l.indent < itemIndent || (l.indent === itemIndent && !l.text.startsWith('- ')))) {
      stepsEnd = i;
      break;
    }
  }
  const starts: number[] = [];
  for (let i = stepsIdx + 1; i < stepsEnd; i++) if (L[i]!.indent === itemIndent && L[i]!.text.startsWith('- ')) starts.push(i);
  const blocks = starts.map((s, k) => ({ start: s, end: starts[k + 1] ?? stepsEnd }));
  const target = blocks.find((b) => runOf(L, b.start, b.end) === job.testStep!.run);
  if (!target) return { ok: false, reason: `could not locate the test step of job "${job.id}" in ${path}` };

  const ids = blocks.map((b) => L.slice(b.start, b.end).map((l) => /^-?\s*id:\s*([\w-]+)/.exec(l.text)?.[1]).find(Boolean));
  const existingId = ids[blocks.indexOf(target)];
  const stepId = existingId ?? (ids.includes('tests') ? 'flakeprint-tests' : 'tests');
  const m = /^(\s*)-(\s+)/.exec(L[target.start]!.raw)!;
  const keyCol = m[1]!.length + 1 + m[2]!.length;
  let last = target.end - 1;
  while (last > target.start && !content(L[last])) last--;

  const replace = new Map<number, string[]>();
  const after = new Map<number, string[]>();
  const changes: string[] = [];
  const reportGlob = job.reportGlob ?? '**/junit*.xml';

  if (!existingId) {
    replace.set(target.start, [`${sp(itemIndent)}- id: ${stepId}`, sp(keyCol) + L[target.start]!.raw.slice(keyCol)]);
    changes.push(`gave the test step \`id: ${stepId}\` so its outcome can be passed to Flakeprint`);
  }
  const step = [
    `${sp(itemIndent)}- name: Flakeprint`,
    `${sp(keyCol)}uses: ${ACTION_REF}`,
    `${sp(keyCol)}if: \${{ !cancelled() }}`,
    `${sp(keyCol)}with:`,
    `${sp(keyCol + 2)}results: "${reportGlob}"`,
    `${sp(keyCol + 2)}test-outcome: \${{ steps.${stepId}.outcome }}`,
    ...(job.hasMatrix ? [`${sp(keyCol + 2)}matrix: \${{ toJSON(matrix) }}`] : []),
  ];
  after.set(last, step);
  changes.push(`added the Flakeprint step after the test step of job \`${job.id}\` (reports: \`${reportGlob}\`${job.hasMatrix ? ', matrix legs compared separately' : ''})`);

  // Permissions, on this job only (a job-level block replaces the workflow-level one for this job).
  const perm = (from: number, to: number, indent: number) => L.findIndex((l, i) => i >= from && i < to && l.indent === indent && /^permissions:/.test(l.text));
  const jobPerm = perm(header + 1, jobEnd, keyIndent);
  const topPerm = L.findIndex((l, i) => (i < jobsIdx || i >= L.length) && l.indent === 0 && /^permissions:/.test(l.text));
  const children = (idx: number) => {
    const out: Array<{ i: number; key: string; value: string }> = [];
    for (let i = idx + 1; i < L.length && (L[i]!.indent > L[idx]!.indent || !content(L[i])); i++) {
      const c = /^([\w-]+):\s*([\w-]+)/.exec(L[i]!.text);
      if (c && content(L[i])) out.push({ i, key: c[1]!, value: c[2]! });
    }
    return out;
  };
  const scalar = (idx: number) => L[idx]!.text.replace(/^permissions:\s*/, '').replace(/\s+#.*$/, '');

  if (jobPerm >= 0) {
    const v = scalar(jobPerm);
    if (v === 'write-all') {
      // already enough
    } else if (v) {
      return { ok: false, reason: `job "${job.id}" in ${path} sets \`permissions: ${v}\`; add contents: write, actions: read and pull-requests: write by hand` };
    } else {
      const kids = children(jobPerm);
      const childIndent = kids.length ? L[kids[0]!.i]!.indent : keyIndent + 2;
      const added: string[] = [];
      for (const [key, need] of NEEDED) {
        const have = kids.find((k) => k.key === key);
        if (have && enough(have.value, need)) continue;
        if (have) replace.set(have.i, [`${sp(childIndent)}${key}: ${need}`]);
        else added.push(`${sp(childIndent)}${key}: ${need}`);
        changes.push(`job \`${job.id}\` permissions: \`${key}: ${need}\``);
      }
      if (added.length) after.set(jobPerm, [...(after.get(jobPerm) ?? []), ...added]);
    }
  } else {
    let base: Array<[string, string]> = [];
    if (topPerm >= 0) {
      const v = scalar(topPerm);
      if (v === 'write-all') base = [];
      else if (v) return { ok: false, reason: `${path} sets \`permissions: ${v}\` for the whole workflow; give job "${job.id}" contents: write, actions: read and pull-requests: write by hand` };
      else base = children(topPerm).map((k) => [k.key, k.value]);
    }
    if (topPerm < 0 || scalar(topPerm) !== 'write-all') {
      // Keep what the workflow already grants this job, then add what Flakeprint needs.
      const merged = new Map(base);
      for (const [key, need] of NEEDED) if (!enough(merged.get(key), need)) merged.set(key, need);
      after.set(header, [`${sp(keyIndent)}permissions:`, ...[...merged].map(([k, v]) => `${sp(keyIndent + 2)}${k}: ${v}`)]);
      changes.push(`job \`${job.id}\` permissions: ${NEEDED.map(([k, v]) => `\`${k}: ${v}\``).join(', ')}${base.length ? ' (plus what the workflow already granted)' : ''}`);
    }
  }

  const out: string[] = [];
  L.forEach((l, i) => {
    out.push(...(replace.get(i) ?? [l.raw]));
    if (after.has(i)) out.push(...after.get(i)!);
  });
  const result = out.join(eol);

  // Check the edit before anyone sees it: valid YAML, the step in the right job, the id wired up.
  try {
    const doc = parse(result) as { jobs?: Record<string, { steps?: Array<Record<string, unknown>>; permissions?: unknown }> };
    const steps = doc.jobs?.[job.id]?.steps ?? [];
    const i = steps.findIndex((s) => s.uses === ACTION_REF);
    const test = steps[i - 1];
    const w = steps[i]?.with as Record<string, unknown> | undefined;
    if (i < 1 || test?.id !== stepId || w?.['test-outcome'] !== `\${{ steps.${stepId}.outcome }}` || test.run === undefined) throw new Error('step check failed');
    const p = doc.jobs?.[job.id]?.permissions;
    if (p !== 'write-all' && !(p && typeof p === 'object' && NEEDED.every(([k, v]) => enough((p as Record<string, string>)[k], v)))) {
      if (!(topPerm >= 0 && scalar(topPerm) === 'write-all' && p === undefined)) throw new Error('permission check failed');
    }
  } catch (e) {
    return { ok: false, reason: `the edited ${path} did not pass the safety check (${(e as Error).message}); add the step by hand` };
  }
  return { ok: true, path, job: job.id, stepId, reportGlob, framework: job.framework, hint: frameworkHint(job.framework), content: result, changes };
}

/** True when some workflow job already runs tests (then Flakeprint edits it rather than adding a second test run). */
export function runsTests(files: Array<{ path: string; text: string }>): boolean {
  return files.some((f) => scanWorkflow(f.path, f.text).jobs.some((j) => j.testStep));
}

/**
 * The first workflow that can take the step. When no workflow runs tests at all, a new workflow
 * that runs them (chosen from the repository's root files) and then Flakeprint. Or why neither works.
 */
export function planSetup(files: Array<{ path: string; text: string }>, project?: ProjectFiles): SetupPlan | { ok: false; reason: string; already: string } {
  const using = files.find((f) => scanWorkflow(f.path, f.text).usesFlakeprint);
  if (using) return { ok: false, reason: `${using.path} already uses Flakeprint`, already: using.path };
  const reasons: string[] = [];
  for (const f of files) {
    const p = planWorkflow(f.path, f.text);
    if (p.ok) return p;
    reasons.push(p.reason);
  }
  if (runsTests(files)) return { ok: false, reason: reasons.join('; ') };
  if (!project) return { ok: false, reason: files.length ? reasons.join('; ') : 'there are no workflow files in .github/workflows' };
  if (files.some((f) => f.path === NEW_WORKFLOW_PATH)) return { ok: false, reason: `${NEW_WORKFLOW_PATH} exists but does not run tests` };
  const n = planNewWorkflow(project);
  if (!n.ok) return { ok: false, reason: `${files.length ? 'no workflow runs tests' : 'there are no workflow files yet'}, and ${n.reason}` };
  return {
    ok: true,
    create: true,
    path: NEW_WORKFLOW_PATH,
    job: 'test',
    stepId: 'tests',
    reportGlob: n.results,
    framework: n.framework,
    hint: undefined,
    content: n.content,
    changes: [`creates \`${NEW_WORKFLOW_PATH}\`: runs the tests on pushes to \`${project.defaultBranch}\`, on pull requests and on demand (${n.stack})`, ...n.notes, 'adds the Flakeprint step after the tests, with `contents: write`, `actions: read` and `pull-requests: write`'],
  };
}

export function setupPrBody(p: Extract<SetupPlan, { ok: true }>, login: string): string {
  return [
    SETUP_MARKER,
    `This pull request ${p.create ? 'creates' : 'adds [Flakeprint](https://github.com/raunaksahahere/flakeprint) to'} \`${p.path}\`${p.create ? ', a workflow that runs your tests and then [Flakeprint](https://github.com/raunaksahahere/flakeprint)' : ''}. Opened by @${login.replace(/[^\w-]/g, '')} from the Flakeprint dashboard; nothing is merged automatically.`,
    '',
    '### Changes',
    ...p.changes.map((c) => `- ${c}`),
    '',
    '### Before merging',
    `- [ ] The test step writes test reports that match \`${p.reportGlob}\`${p.hint ? ` (${p.framework}: ${p.hint})` : ''}. Flakeprint reads JUnit XML, CTRF, go test -json, TRX, NUnit, xUnit, TestNG, Cucumber, Robot and Mocha JSON.`,
    p.create
      ? '- [ ] The install and test commands match how you run the tests (services, environment variables or a different runtime version may need adding). The checks on this pull request run the new workflow, so you can see it work before merging.'
      : `- [ ] Job \`${p.job}\` has every permission it needs: a job-level \`permissions:\` block replaces the workflow default for this job.`,
    '',
    'After merging, the next run records its results on the `flakeprint-data` branch (created on first use). Re-run a failed run to see same-commit flakes in the dashboard.',
  ].join('\n');
}
