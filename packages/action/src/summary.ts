import type { AnalysisReport, AttemptRecord, Evidence, Finding } from '@flakeprint/core';

const STATE_LABEL: Record<Finding['state'], string> = {
  'confirmed-flaky': '🟠 confirmed flaky',
  'suspected-flaky': '🟡 suspected flaky',
  'new-failure': '🔴 new failure',
  broken: '⛔ broken',
  recovering: '🔵 recovering',
};

/** Escape text for a Markdown table cell / inline context. Test output is untrusted. */
export function md(s: string): string {
  return s
    .replace(/[\r\n]+/g, ' ')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\|/g, '\\|')
    .replace(/([`*_[\]#!@])/g, '\\$1');
}

/** Fenced block that untrusted text cannot break out of. */
function fence(s: string): string {
  const longest = Math.max(2, ...[...s.matchAll(/`+/g)].map((m) => m[0].length));
  const f = '`'.repeat(longest + 1);
  return `${f}text\n${s.replace(/\r/g, '')}\n${f}`;
}

const icon = (o: Evidence['outcome']) => (o === 'passed' ? '✅' : o === 'failed' || o === 'error' ? '❌' : o === 'skipped' ? '⏭️' : '❔');

function evidenceLinks(f: Finding): string {
  return f.evidence
    .map((e) => `${icon(e.outcome)} [run ${e.runId} #${e.runAttempt}](${e.links.job ?? e.links.attempt})`)
    .join(' · ');
}

export interface SummaryInput {
  report?: AnalysisReport;
  attempt: AttemptRecord;
  shardPath: string;
  writeStatus: string;
  dataBranch: string;
  reportFiles: string[];
  warnings: string[];
}

export function renderSummary(i: SummaryInput): string {
  const a = i.attempt;
  const out: string[] = [];
  out.push('## Flakeprint');
  out.push('');
  out.push(`Commit \`${a.sha.slice(0, 7)}\` · run [${a.runId} attempt ${a.runAttempt}](${a.links.attempt}) · test step outcome: **${a.testOutcome}**`);
  out.push('');
  out.push(`This attempt: ${a.counts.total} tests — ${a.counts.passed} passed, ${a.counts.failed} failed, ${a.counts.error} errors, ${a.counts.skipped} skipped.`);
  out.push('');

  const r = i.report;
  if (r) {
    const c = r.counts;
    out.push('| confirmed flaky | suspected flaky | new failure | broken | recovering | healthy | executions compared |');
    out.push('|---|---|---|---|---|---|---|');
    out.push(`| ${c['confirmed-flaky']} | ${c['suspected-flaky']} | ${c['new-failure']} | ${c.broken} | ${c.recovering} | ${c.healthy} | ${c.executions} |`);
    out.push('');
    if (r.findings.length) {
      out.push('| State | Test | Pattern (same commit + settings) | Fingerprint | Evidence |');
      out.push('|---|---|---|---|---|');
      for (const f of r.findings.slice(0, 50)) {
        out.push(`| ${STATE_LABEL[f.state]} | ${md(f.name)}<br><sub>${md(f.file || f.testId)}</sub> | ${f.pattern} | ${f.fingerprints.map((x) => `\`${x}\``).join(' ') || '—'}${f.fingerprintChanged ? ' ⚠️ changed' : ''} | ${evidenceLinks(f)} |`);
      }
      if (r.findings.length > 50) out.push(`\n…and ${r.findings.length - 50} more in the JSON report.`);
      out.push('');
      for (const f of r.findings.slice(0, 20)) {
        out.push(`<details><summary>${md(f.name)} — ${STATE_LABEL[f.state]} (${f.confidence} confidence)</summary>`);
        out.push('');
        out.push(md(f.explanation));
        out.push('');
        out.push(`- Test ID: \`${f.testId.replace(/`/g, "'")}\``);
        out.push(`- Settings key: \`${f.settingsKey}\``);
        if (f.missingIn.length) out.push(`- Missing from report in: ${f.missingIn.map((m) => `run ${m.runId} #${m.runAttempt}`).join(', ')}`);
        if (f.otherSettings.length) out.push(`- Same commit, other settings (not compared): ${f.otherSettings.map((o) => `\`${o.settingsKey}\` ${o.outcomes}`).join('; ')}`);
        const msg = f.evidence.find((e) => e.message)?.message;
        if (msg) {
          out.push('');
          out.push(fence(msg.slice(0, 600)));
        }
        out.push('');
        out.push('</details>');
        out.push('');
      }
    } else {
      out.push('No flaky, broken or new failures on this commit.');
      out.push('');
    }
  }

  out.push('<details><summary>Inputs</summary>');
  out.push('');
  out.push(`- Reports read: ${i.reportFiles.length ? i.reportFiles.map((f) => `\`${f}\``).join(', ') : 'none'}`);
  out.push(`- Settings key \`${a.settingsKey}\`: ${md(JSON.stringify(a.settings))}`);
  out.push(`- History: \`${i.dataBranch}\` → \`${i.shardPath}\` (${i.writeStatus})`);
  out.push(`- Detector: ${a.detectorVersion}`);
  out.push('');
  out.push('</details>');
  if (i.warnings.length) {
    out.push('');
    out.push('<details><summary>Warnings</summary>');
    out.push('');
    for (const w of i.warnings) out.push(`- ${md(w)}`);
    out.push('');
    out.push('</details>');
  }
  return out.join('\n') + '\n';
}
