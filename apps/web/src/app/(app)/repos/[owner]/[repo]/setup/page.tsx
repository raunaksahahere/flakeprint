import { frameworkHint, scanWorkflow, suggestStep } from '@flakeprint/core';
import { Panel, Table } from '@/components/ui';
import { SetupFlakeprint } from '@/features/actions/sections';
import { CopyButton } from '@/features/history/CopyButton';
import { RepoNav } from '@/features/history/RepoNav';
import { repoPage } from '@/features/history/repoPage';
import { listShardRefs } from '@/features/runs/runview';

export const dynamic = 'force-dynamic';

/** Guided onboarding: detect workflows and report paths, generate YAML, validate the setup. */
export default async function SetupPage({ params }: { params: Promise<{ owner: string; repo: string }> }) {
  const { owner, repo, gh, cfg } = await repoPage(params, '/setup');
  const files = (await gh.listDir(owner, repo, '.github/workflows')).filter((f) => f.type === 'file' && /\.ya?ml$/.test(f.name));
  const scans = (await Promise.all(files.slice(0, 20).map(async (f) => ({ f, text: await gh.getTextFile(owner, repo, f.path) })))).filter((x) => x.text !== undefined).map((x) => scanWorkflow(x.f.path, x.text!));
  const [shards, runs] = await Promise.all([listShardRefs(gh, owner, repo, cfg.dataBranch), gh.listRuns(owner, repo, 10)]);
  const recorded = new Set((shards?.refs ?? []).map((r) => r.runId));
  const candidate = scans.flatMap((s) => s.jobs.filter((j) => j.testStep).map((j) => ({ s, j })))[0];
  const yaml = suggestStep(candidate?.j);
  const checks: Array<[string, boolean, string]> = [
    ['A workflow uses the Flakeprint action', scans.some((s) => s.usesFlakeprint), scans.some((s) => s.usesFlakeprint) ? scans.filter((s) => s.usesFlakeprint).map((s) => s.path).join(', ') : 'add the step below to the job that runs your tests'],
    [`The ${cfg.dataBranch} branch exists`, !!shards, shards ? `${shards.refs.length} shard(s), ${shards.snapshots.length} snapshot(s)` : 'it is created by the first recorded run (needs contents: write)'],
    ['Recent runs were recorded', runs.some((r) => recorded.has(String(r.id))), `${runs.filter((r) => recorded.has(String(r.id))).length} of the last ${runs.length} runs have Flakeprint data`],
  ];
  return (
    <main id="main" className="center-canvas product-page">
      <RepoNav owner={owner} repo={repo} current="Setup Flakeprint" />
      <h1>Setup Flakeprint</h1>
      <section className="rerun-panel setup-primary" aria-label="Setup Flakeprint">
        <h2>Let Flakeprint do it</h2>
        <SetupFlakeprint gh={gh} owner={owner} repo={repo} />
      </section>
      <h2>1. Checks</h2>
      <Table label="setup checks" head={['Check', 'Result', 'Details']}>
        {checks.map(([name, ok, detail]) => (
          <tr key={name}>
            <td>{name}</td>
            <td>{ok ? 'ok' : 'missing'}</td>
            <td>{detail}</td>
          </tr>
        ))}
      </Table>
      <h2>2. Workflows found</h2>
      {scans.length ? (
        <Table label="workflows" head={['Workflow', 'Job', 'Test step', 'Framework', 'Reports', 'Flakeprint']}>
          {scans.flatMap((s) =>
            s.jobs.map((j) => (
              <tr key={`${s.path}-${j.id}`}>
                <td>
                  <code>{s.path}</code>
                </td>
                <td>{j.id}</td>
                <td>{j.testStep ? <code>{j.testStep.run.split('\n')[0]!.slice(0, 80)}</code> : '—'}</td>
                <td>
                  {j.framework ?? '—'}
                  {j.framework ? (
                    <>
                      <br />
                      <small>{frameworkHint(j.framework)}</small>
                    </>
                  ) : null}
                </td>
                <td>{j.reportGlob ? <code>{j.reportGlob}</code> : '—'}</td>
                <td>{j.flakeprintStep ? 'yes' : 'no'}</td>
              </tr>
            )),
          )}
        </Table>
      ) : (
        <Panel>No workflow files in .github/workflows.</Panel>
      )}
      {scans.some((s) => s.problems.length) ? (
        <Panel role="alert">
          <b>Diagnostics</b>
          <ul>
            {scans.flatMap((s) => s.problems.map((p) => <li key={s.path + p}>{`${s.path}: ${p}`}</li>))}
          </ul>
        </Panel>
      ) : null}
      <details id="by-hand">
        <summary>
          <h2 style={{ display: 'inline' }}>3. Or set it up by hand</h2>
        </summary>
        <p>
          {candidate ? `Generated for job "${candidate.j.id}" in ${candidate.s.path}.` : 'Generic step; put it after the step that runs your tests.'} <CopyButton text={yaml} label="Copy YAML" />
        </p>
        <pre>{yaml}</pre>
      </details>
      <h2>4. Uninstall</h2>
      <p>
        Remove the step from your workflows, then delete the history branch: <code>git push origin --delete {cfg.dataBranch}</code> (or the CLI: <code>flakeprint uninstall</code>). Nothing else is stored anywhere.
      </p>
    </main>
  );
}
