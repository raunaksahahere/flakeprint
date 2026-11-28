import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as core from '@actions/core';
import { QUARANTINE_FILE, evaluateQuarantine, parseQuarantine } from '@flakeprint/core';
import type { QuarantineConfig, QuarantineEvaluation, QuarantineMode, TestResult } from '@flakeprint/core';

export async function loadQuarantine(workspace: string, file: string): Promise<{ config: QuarantineConfig; errors: string[] } | undefined> {
  try {
    return parseQuarantine(await readFile(join(workspace, file || QUARANTINE_FILE), 'utf8'));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw e;
  }
}

/** Evaluate quarantine for this attempt and raise the right annotations. */
export function applyQuarantine(q: { config: QuarantineConfig; errors: string[] }, results: TestResult[], branch: string, override: QuarantineMode | 'auto', warn: (m: string) => void): QuarantineEvaluation {
  const ev = evaluateQuarantine(q.config, results, { branch, errors: q.errors });
  if (override !== 'auto') ev.mode = override;
  for (const e of q.errors) warn(`quarantine file: ${e}`);
  for (const f of ev.fingerprintChanged) {
    core.warning(`Quarantined test failed with a different error fingerprint (${f.actual}, expected ${f.expected}). This could be hiding a real regression, so it is NOT covered by quarantine.`, { title: `Flakeprint: quarantine fingerprint changed — ${f.testId.split('::').pop()}` });
  }
  for (const x of ev.expired) {
    const msg = `Quarantine for ${x.entry.test} expired on ${x.entry.expires} (owner ${x.entry.owner}). It no longer applies; re-review it or remove it.`;
    if (x.status === 'escalated') core.error(msg, { title: 'Flakeprint: quarantine expired (escalated)' });
    else core.warning(msg, { title: 'Flakeprint: quarantine expired' });
  }
  for (const e of ev.expiring) core.notice(`Quarantine for ${e.test} expires on ${e.expires} (owner ${e.owner}).`, { title: 'Flakeprint: quarantine expiring soon' });
  return ev;
}

export function quarantineSummary(ev: QuarantineEvaluation, suppressed: boolean): string {
  const out = ['### Quarantine', '', `Mode: **${ev.mode}**. Quarantined tests still run and are recorded.`, ''];
  if (ev.covered.length) out.push(`- ${ev.covered.length} failing test(s) covered by quarantine: ${ev.covered.map((c) => `\`${c.testId.split('::').pop()}\``).join(', ')}`);
  if (ev.uncovered.length) out.push(`- ${ev.uncovered.length} failing test(s) not quarantined`);
  if (ev.fingerprintChanged.length) out.push(`- ⚠️ ${ev.fingerprintChanged.length} quarantined test(s) failed with a new fingerprint and are **not** covered (possible hidden regression)`);
  if (ev.expired.length) out.push(`- ${ev.expired.length} expired entr${ev.expired.length === 1 ? 'y' : 'ies'} need re-review`);
  if (ev.passing.length) out.push(`- ${ev.passing.length} quarantined test(s) passed in this attempt`);
  if (suppressed) out.push('', '**The test step failed, but every failure is quarantined, so this step passes (`enforce`). The original outcome is kept in the `original-outcome` output and in history.**');
  return out.join('\n') + '\n';
}
