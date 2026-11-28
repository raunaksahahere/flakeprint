import { patternSummary, recommend, recoveryVerified } from '@flakeprint/core';
import type { TestStats } from '@flakeprint/core';
import { Panel } from '@/components/ui';
import type { RepoHistory } from './load';

const LABEL: Record<string, string> = {
  'insufficient-evidence': 'Insufficient evidence',
  'possible-regression': 'Possible regression',
  'known-flake': 'Known flake',
  'likely-environmental': 'Likely environmental',
  'quarantine-review': 'Quarantine review',
  investigate: 'Investigate',
  healthy: 'Healthy',
};

/** Reviewer assistant: a recommendation with the facts behind it. Observed facts only; never decides a merge. */
export function Insights({ h, stats: s, owners, base }: { h: RepoHistory; stats: TestStats; owners: string[]; base: string }) {
  const health = h.health.get(s.idHash) ?? 'healthy';
  const a = recommend(s, health);
  const p = patternSummary(s);
  const r = recoveryVerified(s);
  return (
    <Panel role="note">
      <h2 style={{ marginTop: 0 }}>Reviewer assistant: {LABEL[a.recommendation]}</h2>
      <p>{a.summary}</p>
      <ul>
        {a.reasons.map((x) => (
          <li key={x}>{x}</li>
        ))}
      </ul>
      <p>
        Pattern (heuristic from error text and behaviour): <b>{p.primary}</b>
        {Object.keys(p.counts).length ? ` · ${Object.entries(p.counts).map(([k, v]) => `${k} ${v}`).join(', ')}` : ''}. Recovery: {r.verified ? 'verified' : 'not verified'} ({r.reason}).
        {owners.length ? ` Owner: ${owners.join(', ')}.` : ''}
      </p>
      <p>
        <small>
          This is a ranking of recorded evidence, not a diagnosis, and it never blocks a merge. {a.links.map((l) => <a key={l.href + l.label} href={l.href}>{l.label} </a>)}·{' '}
          <a href={`${base}/tests/${s.idHash}/explain`}>Ask for an AI explanation (optional)</a>
        </small>
      </p>
    </Panel>
  );
}
