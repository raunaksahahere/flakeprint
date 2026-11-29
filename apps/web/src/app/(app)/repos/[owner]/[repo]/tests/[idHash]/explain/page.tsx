import { notFound } from 'next/navigation';
import { evidenceFacts } from '@flakeprint/core';
import { Panel, Table } from '@/components/ui';
import { RepoNav } from '@/features/history/RepoNav';
import { askBackend, backendConfig } from '@/features/history/backend';
import { loadRepoHistory } from '@/features/history/load';
import { repoPage } from '@/features/history/repoPage';

export const dynamic = 'force-dynamic';

/** Observed facts first (always), then an optional AI explanation from the backend, clearly separated. */
export default async function ExplainPage({ params, searchParams }: { params: Promise<{ owner: string; repo: string; idHash: string }>; searchParams: Promise<{ ask?: string }> }) {
  const p = await params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(p.idHash)) notFound();
  const { owner, repo, gh, cfg, base } = await repoPage(Promise.resolve(p), `/tests/${p.idHash}/explain`);
  const h = await loadRepoHistory(gh, owner, repo, cfg.dataBranch);
  const s = h.stats.find((x) => x.idHash === p.idHash);
  if (!s) notFound();
  const facts = evidenceFacts(s, h.health.get(s.idHash) ?? 'healthy');
  const backend = backendConfig();
  const ask = (await searchParams).ask === '1';
  const result = ask && backend ? await askBackend(backend, `${owner}/${repo}`, facts) : undefined;
  return (
    <main id="main" className="center-canvas product-page">
      <RepoNav owner={owner} repo={repo} current="All tests" />
      <h1>
        Explain: <a href={`${base}/tests/${s.idHash}`}>{s.name}</a>
      </h1>
      <h2>Observed facts</h2>
      <p>Recorded evidence only. Nothing in this section comes from an AI model.</p>
      <Table label="facts" head={['Fact', 'Value']}>
        <tr>
          <td>State</td>
          <td>{facts.health}</td>
        </tr>
        <tr>
          <td>Flake rate</td>
          <td>{facts.flakeRate.explanation}</td>
        </tr>
        <tr>
          <td>Same-commit flips / consistently failing commits</td>
          <td>
            {facts.sameCommitFlipCommits} / {facts.consistentlyFailingCommits}
          </td>
        </tr>
        <tr>
          <td>Pattern (heuristic)</td>
          <td>
            {facts.patternHeuristic.primary}
            {facts.patternHeuristic.signals.length ? ` — ${facts.patternHeuristic.signals.join('; ')}` : ''}
          </td>
        </tr>
        <tr>
          <td>Rule-based recommendation</td>
          <td>
            {facts.ruleBasedRecommendation.recommendation}: {facts.ruleBasedRecommendation.reasons.join('; ')}
          </td>
        </tr>
        <tr>
          <td>Duration</td>
          <td>
            mean {facts.duration.meanMs} ms, p95 {facts.duration.p95Ms} ms, trend {facts.duration.trendPct}%, {facts.duration.timeouts} timeout(s)
          </td>
        </tr>
      </Table>
      <h3>Recent failures</h3>
      <Table label="recent failures" head={['When', 'Commit', 'Run', 'Environment', 'Message']}>
        {facts.recentFailures.map((f) => (
          <tr key={f.run + f.when}>
            <td>{f.when.slice(0, 16)}</td>
            <td>
              <code>{f.sha}</code>
            </td>
            <td>
              <a href={f.link}>{f.run}</a>
            </td>
            <td>{f.env}</td>
            <td>
              <small>{f.message ?? ''}</small>
            </td>
          </tr>
        ))}
      </Table>

      <h2>AI explanation (optional)</h2>
      {!backend ? (
        <Panel>AI is down: this dashboard is not connected to a Flakeprint backend (set FLAKEPRINT_BACKEND_URL). The facts above are complete without it.</Panel>
      ) : !ask ? (
        <form method="get">
          <input type="hidden" name="ask" value="1" />
          <p>Sends only the facts above (redacted messages, no source code) to the backend, which asks Gemini for hypotheses and investigation steps.</p>
          <button type="submit">Generate explanation</button>
        </form>
      ) : result && 'error' in result ? (
        <Panel role="alert">AI is down right now: {result.error}. The facts above are complete without it.</Panel>
      ) : result?.ai ? (
        <Panel role="note">
          <p>
            <b>AI-generated, not a diagnosis.</b> {result.disclaimer} Model: {result.servedBy ?? result.model}
            {result.cached ? ' (cached for this evidence)' : ''}. Confidence: {result.ai.confidence}.
          </p>
          <p>{result.ai.summary}</p>
          <h3>Possible explanations</h3>
          <ol>
            {result.ai.hypotheses.map((x) => (
              <li key={x.cause}>
                <b>{x.cause}</b> ({x.likelihood})
                {x.supportingEvidence.length ? <div>For: {x.supportingEvidence.join('; ')}</div> : null}
                {x.evidenceAgainst.length ? <div>Against: {x.evidenceAgainst.join('; ')}</div> : null}
              </li>
            ))}
          </ol>
          <h3>Investigation steps</h3>
          <ol>
            {result.ai.investigationSteps.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ol>
          {result.ai.suggestedChanges?.length ? (
            <>
              <h3>Suggested changes (review before applying)</h3>
              <ol>
                {result.ai.suggestedChanges.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ol>
            </>
          ) : null}
          {result.ai.caveats.length ? <p>Caveats: {result.ai.caveats.join('; ')}</p> : null}
        </Panel>
      ) : (
        <Panel>{result?.disclaimer ?? 'No explanation available.'}</Panel>
      )}
    </main>
  );
}
