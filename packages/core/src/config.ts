import { parse } from 'yaml';
import { DEFAULT_RETRY_POLICY } from './retry.ts';
import type { RetryPolicy } from './retry.ts';

/** `.flakeprint.yml` — every setting has a default; Action inputs override it when given. */
export interface FlakeprintConfig {
  thresholds: { brokenMinRuns: number; recoveryRuns: number; minRunsForScore: number; credibleLevel: number; simhashThreshold: number };
  evidence: { quarantineMinFlipCommits: number; quarantineMinRateLower: number; recoveryVerifiedRuns: number };
  retries: RetryPolicy;
  quarantine: { file: string; mode: 'auto' | 'off' | 'report' | 'enforce'; days: number };
  notifications: { events: string[]; minSeverity: 'info' | 'warning' | 'critical'; maxPerRun: number };
  privacy: { redactPatterns: string[]; storeMessages: boolean; maxMessageChars: number };
  logs: { uploadFullLogs: 'never' };
  cost: { perMinuteUsd: number };
}

export const DEFAULT_CONFIG: FlakeprintConfig = {
  thresholds: { brokenMinRuns: 2, recoveryRuns: 5, minRunsForScore: 5, credibleLevel: 0.9, simhashThreshold: 6 },
  evidence: { quarantineMinFlipCommits: 2, quarantineMinRateLower: 0, recoveryVerifiedRuns: 10 },
  retries: { ...DEFAULT_RETRY_POLICY, enabled: false },
  quarantine: { file: '.flakeprint/quarantine.yml', mode: 'auto', days: 14 },
  notifications: { events: ['new-flake', 'newly-broken', 'escalation', 'quarantine-expiry'], minSeverity: 'info', maxPerRun: 5 },
  privacy: { redactPatterns: [], storeMessages: true, maxMessageChars: 2000 },
  logs: { uploadFullLogs: 'never' },
  cost: { perMinuteUsd: 0.008 },
};

/** Documentation for every setting (rendered into docs/configuration.md). */
export const CONFIG_DOCS: Record<string, string> = {
  'thresholds.brokenMinRuns': 'Consecutive failing executions (same settings) before a test is called broken.',
  'thresholds.recoveryRuns': 'Consecutive passes after a failure before a test counts as healthy again.',
  'thresholds.minRunsForScore': 'Executions on commits where the test also passed before a flake rate is shown.',
  'thresholds.credibleLevel': 'Width of the flake-rate credible interval (0.9 = 90%).',
  'thresholds.simhashThreshold': 'Max SimHash distance for two error fingerprints to count as near-duplicates.',
  'evidence.quarantineMinFlipCommits': 'Commits with a same-commit fail→pass before a test may be proposed for quarantine (never less than 2).',
  'evidence.quarantineMinRateLower': 'Minimum flake-rate lower bound before proposing quarantine.',
  'evidence.recoveryVerifiedRuns': 'Passes since the last failure before an issue is closed as recovered.',
  'retries.enabled': 'Smart retry in `flakeprint retry` (off by default; teams opt in).',
  'retries.maxRetriesPerTest': 'Re-runs per failed test.',
  'retries.budget': 'Total test re-runs per job.',
  'retries.maxFailedTests': 'More failures than this are treated as a real breakage and not retried.',
  'retries.backoffMs': 'Wait before the first retry round; doubles each round.',
  'retries.skipKinds': 'Failure kinds never retried: timeout, network, assertion, resource, crash, unknown.',
  'retries.skipDeterministic': 'Skip tests that failed the last runs with the same fingerprint and never passed on retry.',
  'quarantine.file': 'Quarantine file path.',
  'quarantine.mode': 'auto (use the file), off, report or enforce.',
  'quarantine.days': 'Lifetime of proposed quarantine entries.',
  'notifications.events': 'Events that notify: new-flake, newly-broken, recovery, escalation, quarantine-expiry, assignment.',
  'notifications.minSeverity': 'info, warning or critical.',
  'notifications.maxPerRun': 'More events than this in one run are sent as one summary.',
  'privacy.redactPatterns': 'Extra regular expressions to redact from error text before storage (secrets are always redacted).',
  'privacy.storeMessages': 'Store (redacted) failure messages and stack excerpts. false keeps only fingerprints.',
  'privacy.maxMessageChars': 'Truncate stored messages to this length.',
  'logs.uploadFullLogs': 'Full job logs are never uploaded; Flakeprint links to them on GitHub.',
  'cost.perMinuteUsd': 'CI price per minute for cost estimates (GitHub-hosted Linux 2-core list price by default).',
};

function merge<T>(base: T, over: unknown, path: string, errors: string[]): T {
  if (over === undefined || over === null) return base;
  if (typeof base !== 'object' || base === null || Array.isArray(base)) {
    if (Array.isArray(base)) {
      if (!Array.isArray(over)) errors.push(`${path} must be a list`);
      return (Array.isArray(over) ? over.map(String) : base) as T;
    }
    if (typeof over !== typeof base) {
      errors.push(`${path} must be a ${typeof base}`);
      return base;
    }
    return over as T;
  }
  if (typeof over !== 'object') {
    errors.push(`${path} must be a mapping`);
    return base;
  }
  const out = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(over as Record<string, unknown>)) {
    if (!(k in out)) {
      errors.push(`unknown setting ${path ? path + '.' : ''}${k}`);
      continue;
    }
    out[k] = merge(out[k], v, path ? `${path}.${k}` : k, errors);
  }
  return out as T;
}

export function parseConfig(text: string | undefined): { config: FlakeprintConfig; errors: string[] } {
  const errors: string[] = [];
  if (!text?.trim()) return { config: structuredClone(DEFAULT_CONFIG), errors };
  let raw: unknown;
  try {
    raw = parse(text, { maxAliasCount: 10 });
  } catch (e) {
    return { config: structuredClone(DEFAULT_CONFIG), errors: [`invalid YAML: ${(e as Error).message}`] };
  }
  const config = merge(structuredClone(DEFAULT_CONFIG), raw, '', errors);
  if (config.evidence.quarantineMinFlipCommits < 2) {
    errors.push('evidence.quarantineMinFlipCommits cannot be below 2 (never quarantine on a single failure)');
    config.evidence.quarantineMinFlipCommits = 2;
  }
  if (config.logs.uploadFullLogs !== 'never') errors.push('logs.uploadFullLogs only supports "never"');
  for (const p of config.privacy.redactPatterns) {
    try {
      new RegExp(p);
    } catch {
      errors.push(`privacy.redactPatterns: invalid regex ${p}`);
    }
  }
  return { config, errors };
}

export function renderConfigDocs(): string {
  const flat: Array<[string, unknown]> = [];
  const walk = (o: Record<string, unknown>, p: string) => {
    for (const [k, v] of Object.entries(o)) {
      const key = p ? `${p}.${k}` : k;
      if (v && typeof v === 'object' && !Array.isArray(v)) walk(v as Record<string, unknown>, key);
      else flat.push([key, v]);
    }
  };
  walk(DEFAULT_CONFIG as unknown as Record<string, unknown>, '');
  return [
    '# Configuration (`.flakeprint.yml`)',
    '',
    'Optional. Put it at the repository root. Every setting has a default; Action inputs override the file when they are set. Unknown keys are reported as errors by `flakeprint doctor`.',
    '',
    '| Setting | Default | Meaning |',
    '|---|---|---|',
    ...flat.map(([k, v]) => `| \`${k}\` | \`${JSON.stringify(v)}\` | ${CONFIG_DOCS[k] ?? ''} |`),
    '',
    'Example:',
    '',
    '```yaml',
    'thresholds:',
    '  brokenMinRuns: 3',
    'retries:',
    '  enabled: true',
    '  maxRetriesPerTest: 2',
    'privacy:',
    '  redactPatterns: ["customer-[0-9]+"]',
    '```',
    '',
  ].join('\n');
}
