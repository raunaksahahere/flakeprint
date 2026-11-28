import type { AnalysisReport, Evidence, Finding } from './types.ts';

/** Hidden marker that identifies Flakeprint's one sticky comment on a pull request. */
export const COMMENT_MARKER = '<!-- flakeprint:sticky-comment v1 -->';

/** How a finding reads to a pull-request reviewer. */
export type ReviewLabel = 'known flake' | 'new flake' | 'regression' | 'recovery';

export function reviewLabel(f: Finding): ReviewLabel {
  if (f.state === 'confirmed-flaky' || f.state === 'suspected-flaky') return f.history.priorFailures > 0 ? 'known flake' : 'new flake';
  if (f.state === 'recovering') return 'recovery';
  return 'regression';
}

const LABEL_ORDER: ReviewLabel[] = ['regression', 'new flake', 'known flake', 'recovery'];
const LABEL_TITLE: Record<ReviewLabel, string> = {
  regression: '🔴 Regressions (new or consistent failures, not flaky)',
  'new flake': '🟠 New flaky tests',
  'known flake': '🟡 Known flaky tests',
  recovery: '🔵 Recovering',
};

/** Escape untrusted test text for inline Markdown. */
export function mdInline(s: string): string {
  return s
    .replace(/[\r\n]+/g, ' ')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\|/g, '\\|')
    .replace(/([`*_[\]#!@])/g, '\\$1');
}

/** Fenced block that untrusted text cannot break out of. */
export function mdFence(s: string, lang = 'text'): string {
  const longest = Math.max(2, ...[...s.matchAll(/`+/g)].map((m) => m[0].length));
  const f = '`'.repeat(longest + 1);
  return `${f}${lang}\n${s.replace(/\r/g, '')}\n${f}`;
}

const icon = (o: Evidence['outcome']) => (o === 'passed' ? '✅' : o === 'failed' || o === 'error' ? '❌' : o === 'skipped' ? '⏭️' : '❔');

function link(e: Evidence): string {
  return `[${icon(e.outcome)} run ${e.runId} #${e.runAttempt}](${e.links.job ?? e.links.attempt})`;
}

export interface CommentOptions {
  /** Shown in the footer, e.g. the dashboard URL for this run. */
  dashboardUrl?: string;
  /** Extra lines appended above the footer (quarantine notes, predictions…). */
  extraSections?: string[];
  maxFindings?: number;
}

/** One finding as a collapsible block: state, commit, fingerprint, and the failed vs passed attempts. */
function findingBlock(f: Finding): string {
  const out: string[] = [];
  const failed = f.evidence.filter((e) => e.outcome === 'failed' || e.outcome === 'error');
  const passed = f.evidence.filter((e) => e.outcome === 'passed');
  out.push(`<details><summary><code>${mdInline(f.name).replace(/\\`/g, "'")}</code> — ${f.state} · ${f.pattern}${f.fingerprintChanged ? ' · ⚠️ fingerprint changed' : ''}</summary>`);
  out.push('');
  out.push(mdInline(f.explanation));
  out.push('');
  out.push(`| | |`);
  out.push(`|---|---|`);
  out.push(`| File | ${mdInline(f.file || '—')} |`);
  out.push(`| Commit | \`${f.sha.slice(0, 7)}\` |`);
  out.push(`| Confidence | ${f.confidence} |`);
  out.push(`| Fingerprint | ${f.fingerprints.map((x) => `\`${x}\``).join(' ') || '—'} |`);
  out.push(`| Failed in | ${failed.map(link).join(' · ') || '—'} |`);
  out.push(`| Passed in | ${passed.map(link).join(' · ') || '—'} |`);
  if (f.history.priorFailures) out.push(`| History | ${f.history.priorFailures} earlier failure(s), ${f.history.priorPasses} earlier pass(es) with these settings |`);
  out.push(`| Test ID | \`${f.testId.replace(/`/g, "'")}\` |`);
  const msg = failed.find((e) => e.message)?.message;
  if (msg) {
    out.push('');
    out.push(mdFence(msg.slice(0, 500)));
  }
  out.push('');
  out.push('</details>');
  return out.join('\n');
}

/**
 * The sticky pull-request comment. Groups findings by what they mean for the reviewer, and always
 * starts with {@link COMMENT_MARKER} so the Action can find and update it in place.
 */
export function renderPrComment(report: AnalysisReport, opts: CommentOptions = {}): string {
  const max = opts.maxFindings ?? 30;
  const groups = new Map<ReviewLabel, Finding[]>();
  for (const f of report.findings) {
    const l = reviewLabel(f);
    groups.set(l, [...(groups.get(l) ?? []), f]);
  }
  const c = report.counts;
  const out: string[] = [COMMENT_MARKER, '## Flakeprint', ''];
  const head = `Commit \`${report.sha.slice(0, 7)}\` · ${c.tests} tests across ${c.executions} recorded job attempt(s)`;
  out.push(head);
  out.push('');
  if (!report.findings.length) {
    out.push('✅ No flaky, broken or new failures on this commit.');
  } else {
    const parts = LABEL_ORDER.filter((l) => groups.has(l)).map((l) => `**${groups.get(l)!.length}** ${l}${groups.get(l)!.length === 1 ? '' : 's'}`);
    out.push(parts.join(' · '));
    out.push('');
    out.push('Flaky means the same test failed and passed on this exact commit with identical settings. Regressions are not flaky.');
    let shown = 0;
    for (const l of LABEL_ORDER) {
      const list = groups.get(l);
      if (!list) continue;
      out.push('');
      out.push(`### ${LABEL_TITLE[l]}`);
      out.push('');
      for (const f of list) {
        if (shown >= max) break;
        out.push(findingBlock(f));
        out.push('');
        shown++;
      }
    }
    if (report.findings.length > max) out.push(`…and ${report.findings.length - max} more. See the job summary or JSON report.`);
  }
  for (const s of opts.extraSections ?? []) {
    out.push('');
    out.push(s);
  }
  out.push('');
  const runs = [...new Map(report.inputs.map((i) => [`${i.runId}#${i.runAttempt}`, i])).values()].map((i) => `[${i.runId} #${i.runAttempt}](${i.links.attempt})`);
  out.push(`<sub>Updated ${report.generatedAt} · runs ${runs.join(', ') || '—'} · ${report.detectorVersion}${opts.dashboardUrl ? ` · [dashboard](${opts.dashboardUrl})` : ''}</sub>`);
  return out.join('\n') + '\n';
}

export type StatusPolicy = 'off' | 'warn' | 'block';

export interface StatusDecision {
  state: 'success' | 'failure';
  description: string;
}

/**
 * Commit-status verdict. `block` fails only on regressions (new failures, broken tests); flaky tests
 * never block. When Flakeprint has no report (it could not analyse), it never blocks.
 */
export function statusDecision(report: AnalysisReport | undefined, policy: StatusPolicy): StatusDecision | undefined {
  if (policy === 'off') return undefined;
  if (!report) return { state: 'success', description: 'Flakeprint could not analyse this commit; not blocking.' };
  const c = report.counts;
  const regressions = c['new-failure'] + c.broken;
  const flaky = c['confirmed-flaky'] + c['suspected-flaky'];
  const desc = `${regressions} regression(s), ${flaky} flaky, ${c.recovering} recovering of ${c.tests} tests`;
  if (policy === 'block' && regressions > 0) return { state: 'failure', description: desc };
  return { state: 'success', description: desc };
}
