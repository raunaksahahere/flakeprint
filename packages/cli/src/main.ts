import { mkdir, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { DETECTOR_VERSION, encodeShard, renderPrComment, shardPath } from '@flakeprint/core';
import { analyzeCmd, configCmd, doctor, init, quarantine, record, report, retry, uninstall } from './commands.ts';
import { UsageError, err, out, table, writeLocalShard } from './common.ts';
import { environmentDependent, stress, stressMatrix } from './stress.ts';
import { serveMcp } from './mcp.ts';

const HELP = `flakeprint — flaky-test evidence from your test reports (${DETECTOR_VERSION})

Usage: flakeprint <command> [options]

  record [reports…]        Record this attempt (--history DIR, or --push to the data branch)
  analyze [reports…]       Classify this attempt against history (--json, --markdown)
  preview [reports…]       Print the PR comment this attempt would produce
  report                   Per-test flake rates, impact and advice (--format table|json|csv|pdf, --out FILE)
  quarantine <sub>         validate | list | export --format json|pytest|go|jest | add | propose [--write]
  retry -- <cmd>           Run tests, re-run only allowed failures, keep original failures as evidence
  stress -- <cmd>          Run tests N times across Docker images / env vars / CPU limits
  doctor                   Check the local setup (reports, config, workflows, data branch)
  init                     Print the workflow step for this repository
  config [--docs]          Show the effective .flakeprint.yml (or its documentation)
  uninstall --yes          Delete the flakeprint-data branch from the remote
  mcp                      MCP server over stdio for AI clients (--backend URL or FLAKEPRINT_BACKEND_URL, --no-run, --cwd DIR)

History options: --history DIR (default .flakeprint/history) | --remote URL / --from-branch [--branch flakeprint-data]
Token for remote history: FLAKEPRINT_TOKEN or GITHUB_TOKEN. Reports: JUnit XML, CTRF, go test -json, TRX, NUnit, xUnit, TestNG, Cucumber, Robot, Mocha JSON.`;

const OPTIONS = {
  history: { type: 'string' }, remote: { type: 'string' }, branch: { type: 'string' }, 'from-branch': { type: 'boolean' }, 'no-history': { type: 'boolean' },
  results: { type: 'string', multiple: true }, settings: { type: 'string' }, push: { type: 'boolean' }, json: { type: 'boolean' }, markdown: { type: 'boolean' }, preview: { type: 'boolean' },
  format: { type: 'string' }, top: { type: 'string' }, file: { type: 'string' }, reason: { type: 'string' }, owner: { type: 'string' }, approver: { type: 'string' }, days: { type: 'string' },
  fingerprint: { type: 'string' }, issue: { type: 'string' }, write: { type: 'boolean' }, framework: { type: 'string' }, rerun: { type: 'string' }, 'max-retries': { type: 'string' }, budget: { type: 'string' },
  'no-retry': { type: 'boolean' }, out: { type: 'string' }, offline: { type: 'boolean' }, yes: { type: 'boolean' }, docs: { type: 'boolean' }, 'fail-on': { type: 'string' },
  runs: { type: 'string' }, image: { type: 'string', multiple: true }, env: { type: 'string', multiple: true }, cpus: { type: 'string', multiple: true }, memory: { type: 'string' },
  runtime: { type: 'string' }, parallel: { type: 'string' }, record: { type: 'boolean' }, backend: { type: 'string' }, 'no-run': { type: 'boolean' }, cwd: { type: 'string' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' },
} as const;

export async function main(argv: string[]): Promise<number> {
  const dash = argv.indexOf('--');
  const head = dash === -1 ? argv : argv.slice(0, dash);
  const tail = dash === -1 ? [] : argv.slice(dash + 1);
  const { values: f, positionals } = parseArgs({ args: head, options: OPTIONS, allowPositionals: true, strict: true });
  const [cmd, ...rest] = positionals;
  if (f.version) return out(DETECTOR_VERSION), 0;
  if (!cmd || f.help || cmd === 'help') return out(HELP), 0;
  switch (cmd) {
    case 'record':
      return record(f, rest);
    case 'analyze':
      return analyzeCmd(f, rest);
    case 'preview':
      return analyzeCmd({ ...f, markdown: true }, rest);
    case 'report':
      return report(f);
    case 'quarantine':
      return quarantine(f, rest);
    case 'retry':
      return retry(f, tail);
    case 'doctor':
      return doctor(f);
    case 'init':
      return init();
    case 'config':
      return configCmd(f);
    case 'uninstall':
      return uninstall(f);
    case 'mcp': {
      const backend = f.backend ?? process.env.FLAKEPRINT_BACKEND_URL;
      if (backend && !/^https?:\/\//.test(backend)) throw new UsageError('--backend must be an http(s) URL');
      return serveMcp({ cwd: f.cwd ?? process.cwd(), allowRun: !(f['no-run'] || process.env.FLAKEPRINT_MCP_NO_RUN === 'true'), ...(backend ? { backend } : {}) });
    }
    case 'stress': {
      if (!tail.length) throw new UsageError('usage: flakeprint stress [--runs 5] [--image node:22-alpine …] [--env TZ=UTC …] [--cpus 1 …] [--runtime docker|local] [--parallel 2] [--results glob] [--record] -- <test command>');
      const runtime = (f.runtime ?? (f.image?.length ? 'docker' : 'local')) as 'docker' | 'local';
      const envs = stressMatrix({ images: f.image ?? [], envs: f.env ?? [], cpus: f.cpus ?? [], ...(f.memory ? { memory: f.memory } : {}) });
      const runs = Number(f.runs ?? 5);
      out(`flakeprint stress: ${envs.length} environment(s) × ${runs} run(s), runtime ${runtime}`);
      const r = await stress({ command: tail.join(' '), runs, envs, results: f.results?.length ? f.results : ['**/junit*.xml', '**/TEST-*.xml'], runtime, parallel: Number(f.parallel ?? 2), cwd: process.cwd(), log: (m) => err(m) });
      const envDep = environmentDependent(r.byEnv);
      const flaky = r.report.findings.filter((x) => x.state === 'confirmed-flaky');
      out('');
      out(`Confirmed flaky (failed and passed in the same environment): ${flaky.length}`);
      if (flaky.length) out(table(['Test', 'Environment', 'Pattern'], flaky.map((x) => [x.name.slice(0, 60), r.runs.find((y) => y.shard.attempt.settingsKey === x.settingsKey)?.env.label ?? x.settingsKey, x.pattern])));
      out(`Environment-dependent (always fails in one environment, passes in another): ${envDep.length}`);
      if (envDep.length) out(table(['Test', 'Fails in', 'Passes in'], envDep.map((x) => [x.testId.split('::').pop()!.slice(0, 50), x.failsIn.join('; '), x.passesIn.join('; ')])));
      const broken = r.report.findings.filter((x) => x.state === 'broken');
      if (broken.length) out(`Failing in every run of an environment: ${broken.map((b) => b.name).join(', ')}`);
      if (f.json) out(JSON.stringify({ report: r.report, environmentDependent: envDep }, null, 2));
      if (f.markdown) out(renderPrComment(r.report));
      if (f.record) {
        const dir = f.history ?? '.flakeprint/history';
        for (const run of r.runs) await writeLocalShard(dir, run.shard);
        out(`recorded ${r.runs.length} attempt(s) in ${dir}`);
      }
      await mkdir('.flakeprint', { recursive: true });
      await writeFile('.flakeprint/stress-report.json', JSON.stringify({ environments: envs.map((e) => e.label), runs: r.runs.map((x) => ({ env: x.env.label, index: x.index, exitCode: x.exitCode, ms: x.ms, counts: x.shard.attempt.counts, shard: shardPath(x.shard.attempt), bytes: encodeShard(x.shard).length })), report: r.report, environmentDependent: envDep }, null, 2));
      return flaky.length || envDep.length ? 2 : 0;
    }
    default:
      throw new UsageError(`unknown command "${cmd}". Run flakeprint --help.`);
  }
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('flakeprint.mjs') || process.argv[1]?.endsWith('/flakeprint')) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e: Error) => {
      err(e instanceof UsageError || e.name === 'TypeError' ? e.message : `flakeprint: ${e.message}`);
      process.exit(e instanceof UsageError ? 64 : 1);
    },
  );
}
