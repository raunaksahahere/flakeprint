import { parse, stringify } from 'yaml';
import { isFailure } from './record.ts';
import type { TestStats } from './stats.ts';
import type { AnalysisReport, TestResult } from './types.ts';

export const QUARANTINE_FILE = '.flakeprint/quarantine.yml';

export type QuarantineMode = 'off' | 'report' | 'enforce';

export interface QuarantineEntry {
  /** Stable test ID (`file::class::name`). `*` wildcards allowed. */
  test: string;
  /** Expected error fingerprint. If the test fails with a different one, it is NOT covered. */
  fingerprint?: string;
  reason: string;
  owner: string;
  approver: string;
  since: string;
  expires: string;
  issue?: string;
  recovery?: string;
  evidence?: string;
}

export interface QuarantineConfig {
  version: 1;
  limits: { maxEntries: number; maxDays: number };
  /** Branch glob → mode. First match wins; default applies otherwise. */
  branches: Array<{ pattern: string; mode: QuarantineMode }>;
  defaultMode: QuarantineMode;
  entries: QuarantineEntry[];
}

export const DEFAULT_QUARANTINE: QuarantineConfig = { version: 1, limits: { maxEntries: 25, maxDays: 30 }, branches: [], defaultMode: 'report', entries: [] };

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function parseQuarantine(text: string): { config: QuarantineConfig; errors: string[] } {
  const errors: string[] = [];
  let raw: Record<string, unknown>;
  try {
    raw = (parse(text, { maxAliasCount: 10 }) ?? {}) as Record<string, unknown>;
  } catch (e) {
    return { config: { ...DEFAULT_QUARANTINE }, errors: [`invalid YAML: ${(e as Error).message}`] };
  }
  const cfg: QuarantineConfig = { ...DEFAULT_QUARANTINE, limits: { ...DEFAULT_QUARANTINE.limits }, branches: [], entries: [] };
  if (raw.version !== undefined && raw.version !== 1) errors.push(`unsupported version ${String(raw.version)}`);
  const limits = (raw.limits ?? {}) as Record<string, unknown>;
  if (Number.isInteger(limits.maxEntries)) cfg.limits.maxEntries = limits.maxEntries as number;
  if (Number.isInteger(limits.maxDays)) cfg.limits.maxDays = limits.maxDays as number;
  const mode = (v: unknown): QuarantineMode | undefined => (v === 'off' || v === 'report' || v === 'enforce' ? v : undefined);
  if (raw.mode !== undefined) {
    const m = mode(raw.mode);
    if (m) cfg.defaultMode = m;
    else errors.push(`mode must be off, report or enforce`);
  }
  const branches = (raw.branches ?? {}) as Record<string, unknown>;
  for (const [pattern, m] of Object.entries(branches)) {
    const mm = mode(m);
    if (mm) cfg.branches.push({ pattern, mode: mm });
    else errors.push(`branches.${pattern}: mode must be off, report or enforce`);
  }
  const entries = Array.isArray(raw.entries) ? raw.entries : [];
  entries.forEach((e: Record<string, unknown>, i) => {
    const where = `entries[${i}]`;
    const str = (k: string) => (e[k] === undefined || e[k] === null ? undefined : e[k] instanceof Date ? (e[k] as Date).toISOString().slice(0, 10) : String(e[k]));
    const entry = { test: str('test'), fingerprint: str('fingerprint'), reason: str('reason'), owner: str('owner'), approver: str('approver'), since: str('since'), expires: str('expires'), issue: str('issue'), recovery: str('recovery'), evidence: str('evidence') };
    const missing = (['test', 'reason', 'owner', 'approver', 'since', 'expires'] as const).filter((k) => !entry[k]);
    if (missing.length) return errors.push(`${where}: missing ${missing.join(', ')}`);
    if (!DATE.test(entry.since!) || !DATE.test(entry.expires!)) return errors.push(`${where}: since/expires must be YYYY-MM-DD`);
    const days = (Date.parse(entry.expires!) - Date.parse(entry.since!)) / 86_400_000;
    if (days <= 0) return errors.push(`${where}: expires must be after since`);
    if (days > cfg.limits.maxDays) errors.push(`${where}: ${days} days exceeds limits.maxDays (${cfg.limits.maxDays})`);
    if (entry.owner === entry.approver) errors.push(`${where}: approver must be a different person than owner`);
    if (entry.fingerprint && !/^fp_[0-9a-f]{12}$/.test(entry.fingerprint)) errors.push(`${where}: fingerprint must look like fp_xxxxxxxxxxxx`);
    const clean = Object.fromEntries(Object.entries(entry).filter(([, v]) => v !== undefined)) as unknown as QuarantineEntry;
    cfg.entries.push(clean);
  });
  if (cfg.entries.length > cfg.limits.maxEntries) errors.push(`${cfg.entries.length} entries exceed limits.maxEntries (${cfg.limits.maxEntries})`);
  return { config: cfg, errors };
}

function glob(p: string): RegExp {
  return new RegExp('^' + p.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$');
}

export function modeForBranch(cfg: QuarantineConfig, branch: string): QuarantineMode {
  return cfg.branches.find((b) => glob(b.pattern).test(branch))?.mode ?? cfg.defaultMode;
}

export type EntryStatus = 'active' | 'expiring' | 'expired' | 'escalated';

export function entryStatus(e: QuarantineEntry, now: Date, warnDays = 3, escalateDays = 7): EntryStatus {
  const end = Date.parse(e.expires + 'T23:59:59Z');
  const t = now.getTime();
  if (t > end + escalateDays * 86_400_000) return 'escalated';
  if (t > end) return 'expired';
  if (end - t <= warnDays * 86_400_000) return 'expiring';
  return 'active';
}

export interface QuarantineEvaluation {
  mode: QuarantineMode;
  /** Failing results in this attempt covered by an active entry (fingerprint matches, if set). */
  covered: Array<{ testId: string; entry: QuarantineEntry; fingerprint?: string }>;
  /** Failing results not covered: these still fail the job under `enforce`. */
  uncovered: string[];
  /** Quarantined tests failing with a *different* fingerprint — could be hiding a real regression. */
  fingerprintChanged: Array<{ testId: string; expected: string; actual: string }>;
  expired: Array<{ entry: QuarantineEntry; status: EntryStatus }>;
  expiring: QuarantineEntry[];
  /** Entries whose tests now look healthy (candidates for removal). */
  passing: QuarantineEntry[];
  errors: string[];
}

export function evaluateQuarantine(cfg: QuarantineConfig, results: TestResult[], o: { branch: string; now?: Date; errors?: string[] }): QuarantineEvaluation {
  const now = o.now ?? new Date();
  const mode = modeForBranch(cfg, o.branch);
  const ev: QuarantineEvaluation = { mode, covered: [], uncovered: [], fingerprintChanged: [], expired: [], expiring: [], passing: [], errors: o.errors ?? [] };
  const live = cfg.entries.map((e) => ({ e, re: glob(e.test), status: entryStatus(e, now) }));
  for (const x of live) {
    if (x.status === 'expired' || x.status === 'escalated') ev.expired.push({ entry: x.e, status: x.status });
    else if (x.status === 'expiring') ev.expiring.push(x.e);
  }
  for (const r of results) {
    const hit = live.find((x) => x.re.test(r.testId));
    if (!isFailure(r.outcome)) {
      if (hit && r.outcome === 'passed' && !ev.passing.includes(hit.e)) ev.passing.push(hit.e);
      continue;
    }
    const usable = hit && (hit.status === 'active' || hit.status === 'expiring');
    if (usable && hit!.e.fingerprint && r.fingerprint && hit!.e.fingerprint !== r.fingerprint) {
      ev.fingerprintChanged.push({ testId: r.testId, expected: hit!.e.fingerprint, actual: r.fingerprint });
      ev.uncovered.push(r.testId);
    } else if (usable) ev.covered.push({ testId: r.testId, entry: hit!.e, ...(r.fingerprint ? { fingerprint: r.fingerprint } : {}) });
    else ev.uncovered.push(r.testId);
  }
  return ev;
}

/**
 * Candidates for a quarantine PR. Only tests with at least `minFlipCommits` same-commit fail→pass
 * commits are proposed — a test is never quarantined on a single failure.
 */
export function proposeEntries(stats: TestStats[], cfg: QuarantineConfig, o: { now?: Date; minFlipCommits?: number; minLower?: number; days?: number; owners?: (file: string) => string[]; approver?: string; evidenceBase?: string } = {}): QuarantineEntry[] {
  const now = o.now ?? new Date();
  const existing = new Set(cfg.entries.filter((e) => entryStatus(e, now) !== 'escalated' && entryStatus(e, now) !== 'expired').map((e) => e.test));
  const since = now.toISOString().slice(0, 10);
  const days = Math.min(o.days ?? 14, cfg.limits.maxDays);
  const expires = new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10);
  const room = Math.max(0, cfg.limits.maxEntries - existing.size);
  return stats
    .filter((s) => s.flipCommits >= (o.minFlipCommits ?? 2) && !existing.has(s.testId) && s.flakeRate.lower >= (o.minLower ?? 0))
    .sort((a, b) => b.impact.severity - a.impact.severity)
    .slice(0, room)
    .map((s) => {
      const fp = s.fingerprints.length === 1 ? s.fingerprints[0]!.fingerprint : undefined;
      const e: QuarantineEntry = {
        test: s.testId,
        reason: `Flaky on ${s.flipCommits} commits (failed and passed with identical settings). ${s.flakeRate.explanation}`,
        owner: o.owners?.(s.file)[0] ?? '(set owner)',
        approver: o.approver ?? '(human approver)',
        since,
        expires,
        recovery: '10 consecutive passes with the same settings',
      };
      if (fp) e.fingerprint = fp;
      if (o.evidenceBase) e.evidence = `${o.evidenceBase}/tests/${s.idHash}`;
      return e;
    });
}

/** Render the config back to YAML (stable key order, header comment). */
export function renderQuarantine(cfg: QuarantineConfig): string {
  const doc: Record<string, unknown> = { version: 1, mode: cfg.defaultMode, limits: cfg.limits };
  if (cfg.branches.length) doc.branches = Object.fromEntries(cfg.branches.map((b) => [b.pattern, b.mode]));
  doc.entries = cfg.entries.map((e) => {
    const o: Record<string, string> = {};
    for (const k of ['test', 'fingerprint', 'reason', 'owner', 'approver', 'since', 'expires', 'issue', 'recovery', 'evidence'] as const) if (e[k]) o[k] = e[k]!;
    return o;
  });
  return `# Flakeprint quarantine. Quarantined tests keep running and their results are recorded.\n# Under mode: enforce, their failures (with the expected fingerprint) do not fail the job.\n# Entries expire; expired entries stop applying and need re-review.\n${stringify(doc, { lineWidth: 0 })}`;
}

/** Runner integrations. Tests still run where possible; these only change how failures count. */
export function exportQuarantine(cfg: QuarantineConfig, format: 'pytest' | 'go' | 'json' | 'jest', now = new Date()): string {
  const active = cfg.entries.filter((e) => ['active', 'expiring'].includes(entryStatus(e, now)));
  if (format === 'json') return JSON.stringify(active.map((e) => ({ test: e.test, fingerprint: e.fingerprint ?? null, expires: e.expires })), null, 2) + '\n';
  if (format === 'go') {
    // go test -skip takes a regex of test names (the last ID segment).
    const names = active.map((e) => e.test.split('::').pop()!).filter(Boolean);
    return names.length ? `-skip '^(${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})$'\n` : '\n';
  }
  if (format === 'jest') {
    // A name list for the helper in integrations/jest; tests still run, failures are reported as quarantined.
    return JSON.stringify(active.map((e) => e.test.split('::').pop()!), null, 2) + '\n';
  }
  // pytest: node ids for the bundled plugin (marks as xfail(strict=False) so the test still runs).
  return active.map((e) => {
    const [file, cls, ...name] = e.test.split('::');
    const n = name.join('::');
    // pytest classnames are `pkg.module.TestClass` or just `pkg.module`; only real classes become part of the node id.
    const last = (cls ?? '').split('.').pop() ?? '';
    return /^Test/.test(last) ? `${file}::${last}::${n}` : `${file}::${n}`;
  }).join('\n') + '\n';
}

/** Impact of quarantine over history: suppressed failures per entry. */
export function quarantineImpact(reports: Array<Pick<AnalysisReport, 'sha'>>, applied: Array<{ testId: string; at: string }>) {
  const per = new Map<string, number>();
  for (const a of applied) per.set(a.testId, (per.get(a.testId) ?? 0) + 1);
  return { commits: reports.length, suppressed: applied.length, perTest: [...per].map(([testId, n]) => ({ testId, suppressed: n })).sort((a, b) => b.suppressed - a.suppressed) };
}
