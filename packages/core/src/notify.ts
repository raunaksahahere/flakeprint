import type { TestStats } from './stats.ts';
import type { AnalysisReport, Finding } from './types.ts';

export type NotifyEvent = 'new-flake' | 'newly-broken' | 'recovery' | 'escalation' | 'quarantine-expiry' | 'assignment';
export type Channel = 'slack' | 'teams' | 'discord' | 'generic';

export interface Notification {
  event: NotifyEvent;
  /** Dedupe key: same key ⇒ same notification. */
  key: string;
  title: string;
  text: string;
  url?: string;
  testId?: string;
  severity: 'info' | 'warning' | 'critical';
}

export interface NotifyTarget {
  channel: Channel;
  url: string;
}

/** Parse `slack=https://…` lines (one per line or comma). A bare URL is treated as generic JSON. */
export function parseTargets(input: string): NotifyTarget[] {
  return input
    .split(/[\n,]/)
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => {
      const m = /^(slack|teams|discord|generic)=(https:\/\/\S+)$/.exec(x);
      if (m) return { channel: m[1] as Channel, url: m[2]! };
      if (/^https:\/\/\S+$/.test(x)) return { channel: 'generic' as const, url: x };
      throw new Error(`invalid notify target (use slack=https://…, teams=…, discord=… or generic=…)`);
    });
}

/**
 * Events from one commit's report. Only first-time transitions notify, which keeps it quiet:
 * a known flake failing again does not page anyone.
 */
export function eventsFromReport(report: AnalysisReport, runUrl: string): Notification[] {
  const out: Notification[] = [];
  const short = report.sha.slice(0, 7);
  for (const f of report.findings) {
    const link = f.evidence.find((e) => e.outcome === 'failed' || e.outcome === 'error')?.links.job ?? runUrl;
    if (f.state === 'confirmed-flaky' && f.history.priorFailures === 0) {
      out.push({ event: 'new-flake', key: `new-flake:${f.idHash}:${f.settingsKey}`, title: `New flaky test: ${f.name}`, text: `${f.pattern} on ${short} with identical settings. ${f.explanation}`, url: link, testId: f.testId, severity: 'warning' });
    }
    if (f.state === 'broken' && f.history.priorFailures === 0) {
      out.push({ event: 'newly-broken', key: `newly-broken:${f.idHash}:${report.sha}`, title: `Test is failing consistently: ${f.name}`, text: `${f.pattern} on ${short}. Not flaky — likely a regression.`, url: link, testId: f.testId, severity: 'critical' });
    }
    if (f.state === 'recovering' && f.history.consecutivePassesSinceFailure === 1) {
      out.push({ event: 'recovery', key: `recovery:${f.idHash}:${report.sha}`, title: `Recovering: ${f.name}`, text: `Passed on ${short} after ${f.history.priorFailures} earlier failure(s).`, url: runUrl, testId: f.testId, severity: 'info' });
    }
  }
  return out;
}

export interface NotifyPolicy {
  events: NotifyEvent[];
  minSeverity: Notification['severity'];
  /** Suppress when more than this many notifications in one run (send a single summary instead). */
  maxPerRun: number;
}

export const DEFAULT_NOTIFY_POLICY: NotifyPolicy = { events: ['new-flake', 'newly-broken', 'escalation', 'quarantine-expiry'], minSeverity: 'info', maxPerRun: 5 };

const RANK = { info: 0, warning: 1, critical: 2 } as const;

export function applyPolicy(list: Notification[], p: NotifyPolicy, alreadySent: Set<string> = new Set()): Notification[] {
  const seen = new Set<string>();
  const kept = list.filter((n) => p.events.includes(n.event) && RANK[n.severity] >= RANK[p.minSeverity] && !alreadySent.has(n.key) && !seen.has(n.key) && seen.add(n.key));
  if (kept.length <= p.maxPerRun) return kept;
  const worst = kept.reduce((a, b) => (RANK[b.severity] > RANK[a.severity] ? b : a));
  return [{ event: worst.event, key: `summary:${kept.map((k) => k.key).join('|')}`, title: `Flakeprint: ${kept.length} test reliability events`, text: kept.map((k) => `• ${k.title}`).join('\n'), ...(worst.url ? { url: worst.url } : {}), severity: worst.severity }];
}

/** Channel-specific payload. Plain text only: test names are untrusted and never rendered as markup. */
export function payload(n: Notification, channel: Channel): unknown {
  const plain = (s: string) => s.replace(/[<>&]/g, (c) => ({ '<': '‹', '>': '›', '&': '＆' })[c]!).replace(/@(everyone|here|channel)/g, '@​$1');
  const text = `${plain(n.title)}\n${plain(n.text)}${n.url ? `\n${n.url}` : ''}`;
  if (channel === 'slack') return { text, unfurl_links: false };
  if (channel === 'discord') return { content: text.slice(0, 1900), allowed_mentions: { parse: [] } };
  if (channel === 'teams') return { '@type': 'MessageCard', '@context': 'https://schema.org/extensions', summary: plain(n.title), title: plain(n.title), text: plain(n.text), ...(n.url ? { potentialAction: [{ '@type': 'OpenUri', name: 'Open', targets: [{ os: 'default', uri: n.url }] }] } : {}) };
  return { source: 'flakeprint', ...n };
}

export async function send(targets: NotifyTarget[], list: Notification[], fetchImpl: typeof fetch = fetch): Promise<Array<{ target: Channel; key: string; ok: boolean; status?: number; error?: string }>> {
  const results: Array<{ target: Channel; key: string; ok: boolean; status?: number; error?: string }> = [];
  for (const t of targets)
    for (const n of list) {
      try {
        const res = await fetchImpl(t.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload(n, t.channel)), signal: AbortSignal.timeout(10_000) });
        results.push({ target: t.channel, key: n.key, ok: res.ok, status: res.status });
      } catch (e) {
        results.push({ target: t.channel, key: n.key, ok: false, error: (e as Error).message });
      }
    }
  return results;
}

/** Shields.io endpoint badge: https://img.shields.io/endpoint?url=<raw badge.json URL> */
export function badgeJson(flaky: number, tracked: number): { schemaVersion: 1; label: string; message: string; color: string } {
  const color = flaky === 0 ? 'brightgreen' : flaky <= 2 ? 'yellow' : flaky <= 10 ? 'orange' : 'red';
  return { schemaVersion: 1, label: 'flaky tests', message: `${flaky} of ${tracked}`, color };
}

export interface DigestInput {
  repo: string;
  from: string;
  to: string;
  stats: TestStats[];
  health: (s: TestStats) => string;
  owners: (file: string) => string[];
  issues: Array<{ number: number; title: string; url: string; createdAt: string; assignees: string[]; acknowledged: boolean; idHash?: string }>;
  slaDays: number;
  dashboardUrl?: string;
}

/** Weekly digest Markdown. Worded around tests and workload, never around blaming people. */
export function renderDigest(d: DigestInput): string {
  const inWindow = (iso?: string) => !!iso && iso >= d.from && iso < d.to;
  const flaky = d.stats.filter((s) => d.health(s) === 'flaky');
  const newFlaky = flaky.filter((s) => inWindow(s.timeline.find((e) => e.failed && s.timeline.some((x) => !x.failed && x.sha === e.sha && x.settingsKey === e.settingsKey))?.recordedAt));
  const recovered = d.stats.filter((s) => d.health(s) === 'recovered' && s.recoveries.some((r) => inWindow(r.recordedAt)));
  const broken = d.stats.filter((s) => d.health(s) === 'broken');
  const minutes = flaky.reduce((t, s) => t + s.impact.ciMinutesLost, 0);
  const now = Date.parse(d.to);
  const overdue = d.issues.filter((i) => now - Date.parse(i.createdAt) > d.slaDays * 86_400_000);
  const unacked = d.issues.filter((i) => !i.acknowledged);
  const load = new Map<string, number>();
  for (const s of flaky) for (const o of d.owners(s.file).length ? d.owners(s.file) : ['(unowned)']) load.set(o, (load.get(o) ?? 0) + 1);
  const link = (s: TestStats) => (d.dashboardUrl ? `[${s.name.replace(/[[\]|]/g, '')}](${d.dashboardUrl}/tests/${s.idHash})` : `\`${s.name.replace(/`/g, "'")}\``);
  const out = [
    '<!-- flakeprint:digest -->',
    `## Flakeprint weekly digest — ${d.repo}`,
    '',
    `${d.from.slice(0, 10)} → ${d.to.slice(0, 10)}`,
    '',
    `| Flaky now | New this week | Recovered this week | Broken | CI minutes lost to flakes | Open issues | Unacknowledged | Past ${d.slaDays}-day target |`,
    '|---|---|---|---|---|---|---|---|',
    `| ${flaky.length} | ${newFlaky.length} | ${recovered.length} | ${broken.length} | ${Math.round(minutes * 10) / 10} | ${d.issues.length} | ${unacked.length} | ${overdue.length} |`,
    '',
  ];
  if (newFlaky.length) out.push('### New flaky tests', '', ...newFlaky.map((s) => `- ${link(s)} — ${s.flakeRate.explanation}`), '');
  if (recovered.length) out.push('### Recovered', '', ...recovered.map((s) => `- ${link(s)}`), '');
  const top = [...flaky].sort((a, b) => b.impact.ciMinutesLost - a.impact.ciMinutesLost).slice(0, 5);
  if (top.length) out.push('### Costliest flaky tests', '', ...top.map((s) => `- ${link(s)} — ${s.impact.blockedAttempts} blocked attempt(s), ${s.impact.ciMinutesLost} CI minutes`), '');
  if (overdue.length) out.push(`### Open longer than ${d.slaDays} days`, '', ...overdue.map((i) => `- #${i.number} ${i.title.replace(/[<>]/g, '')} (${Math.floor((now - Date.parse(i.createdAt)) / 86_400_000)} days${i.assignees.length ? '' : ', unassigned'})`), '');
  if (load.size) out.push('### Flaky tests per owning team (from CODEOWNERS)', '', ...[...load].sort((a, b) => b[1] - a[1]).map(([o, n]) => `- ${o.replace(/^@/, '')}: ${n}`), '');
  out.push('<sub>Generated by Flakeprint from same-commit evidence in the flakeprint-data branch.</sub>');
  return out.join('\n') + '\n';
}

/** Issue body for one flaky test (marker lets the Action find it again). */
export function issueBody(f: Finding, owners: string[], dashboardUrl?: string): string {
  return [
    `<!-- flakeprint:test:${f.idHash} -->`,
    `**${f.name.replace(/[<>]/g, '')}** failed and passed on the same commit with identical settings.`,
    '',
    `- Test ID: \`${f.testId.replace(/`/g, "'")}\``,
    `- File: \`${(f.file || '—').replace(/`/g, "'")}\``,
    `- First seen: commit \`${f.sha.slice(0, 7)}\`, pattern ${f.pattern}`,
    `- Fingerprint(s): ${f.fingerprints.map((x) => `\`${x}\``).join(' ') || '—'}`,
    `- Owners (CODEOWNERS): ${owners.length ? owners.map((o) => o.replace(/^@/, '')).join(', ') : 'none found'}`,
    ...(dashboardUrl ? [`- Dashboard: ${dashboardUrl}/tests/${f.idHash}`] : []),
    '',
    'Evidence:',
    ...f.evidence.filter((e) => e.sha === f.sha).map((e) => `- ${e.outcome} — run ${e.runId} attempt ${e.runAttempt}: ${e.links.job ?? e.links.attempt}`),
    '',
    'Flakeprint comments here when it sees this test flake again, and closes the issue after a verified recovery. Add the `flakeprint:ack` label or assign someone to acknowledge it.',
  ].join('\n');
}
