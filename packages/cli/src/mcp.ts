import { spawn } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { AnalysisReport } from '@flakeprint/core';
import { INSTRUCTIONS, createServer, fail, httpApi, ok, registerRemoteTools, renderAnalysis, testsTable } from '@flakeprint/mcp';
import type { McpServer, Row } from '@flakeprint/mcp';
import { z } from 'zod';

/**
 * `flakeprint mcp`: a stdio MCP server on the user's own machine. Local tools work on the current
 * directory (its reports, its .flakeprint/history or data branch, and its test command). With a
 * backend URL the hosted tools (history, explanations, stress runs, tickets) are added too.
 *
 * Stdout is the MCP channel, so local tools run the CLI itself as a child process and capture its
 * output instead of printing.
 */
export interface McpOptions {
  cwd: string;
  backend?: string;
  /** false = no tool may run a test command (`--no-run`). */
  allowRun: boolean;
  /** CLI entry to spawn for local tools (defaults to this process's script). */
  cliEntry?: string;
}

interface Exec {
  code: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

function runCli(entry: string, args: string[], cwd: string, timeoutMs: number): Promise<Exec> {
  return new Promise((done) => {
    const p = spawn(process.execPath, [entry, ...args], { cwd, stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    p.stdout.on('data', (d: Buffer) => (stdout = (stdout + d.toString()).slice(-2_000_000)));
    p.stderr.on('data', (d: Buffer) => (stderr = (stderr + d.toString()).slice(-20_000)));
    const t = setTimeout(() => {
      timedOut = true;
      p.kill('SIGTERM');
    }, timeoutMs);
    p.on('error', (e) => {
      clearTimeout(t);
      done({ code: 127, stdout, stderr: stderr + e.message, timedOut });
    });
    p.on('close', (code) => {
      clearTimeout(t);
      done({ code: code ?? 1, stdout, stderr, timedOut });
    });
  });
}

const tail = (s: string, n = 4000) => (s.length > n ? '…' + s.slice(-n) : s);
const historyArg = z.enum(['local', 'data-branch', 'none']).optional().describe("History to compare against: 'local' = .flakeprint/history (default), 'data-branch' = the repo's flakeprint-data branch (needs FLAKEPRINT_TOKEN/GITHUB_TOKEN), 'none'");
const histFlags = (h?: string) => (h === 'data-branch' ? ['--from-branch'] : h === 'none' ? ['--no-history'] : []);

async function freshJson(file: string, since: number): Promise<any> {
  try {
    if ((await stat(file)).mtimeMs + 1000 < since) return undefined;
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return undefined;
  }
}

export function localServer(o: McpOptions): McpServer {
  const entry = o.cliEntry ?? process.argv[1]!;
  const cwd = resolve(o.cwd);
  const cli = (args: string[], timeoutMs = 300_000) => runCli(entry, args, cwd, timeoutMs);
  const instructions = `${INSTRUCTIONS}\n- Local tools (analyze_local_reports, local_report, run_tests, doctor, setup_workflow, propose_quarantine) work on ${cwd}.${o.allowRun ? ' run_tests executes a shell command on this machine: only run the command the user asked for.' : ' Running test commands is disabled (--no-run).'}${o.backend ? `\n- Hosted tools use the backend at ${o.backend}.` : '\n- No backend configured (set FLAKEPRINT_BACKEND_URL or --backend), so hosted tools are not available.'}`;
  const server = createServer('flakeprint', instructions);
  if (o.backend) registerRemoteTools(server, { api: httpApi(o.backend) });

  const cliError = (what: string, r: Exec): CallToolResult => fail(`${what} failed (exit ${r.code}${r.timedOut ? ', timed out' : ''}).\n${tail(r.stderr || r.stdout)}`);

  server.registerTool(
    'analyze_local_reports',
    {
      title: 'Analyze local test reports',
      description: `Classify the test reports in ${cwd} (default globs **/junit*.xml, **/TEST-*.xml; any supported format) against recorded history: confirmed/suspected flaky, new failures, broken, recovering. Nothing is written.`,
      inputSchema: { paths: z.array(z.string().min(1).max(500)).max(100).optional().describe('Report files or globs, relative to the project'), history: historyArg, settings: z.string().max(200).optional().describe('Extra settings label, e.g. "node=24"') },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (a) => {
      const r = await cli(['analyze', '--json', ...histFlags(a.history), ...(a.settings ? ['--settings', a.settings] : []), ...(a.paths ?? [])]);
      if (r.code !== 0 && r.code !== 1) return cliError('flakeprint analyze', r);
      let report: AnalysisReport;
      try {
        report = JSON.parse(r.stdout) as AnalysisReport;
      } catch {
        return cliError('flakeprint analyze', r);
      }
      const warn = r.stderr.trim() ? `\n\nWarnings:\n${tail(r.stderr, 2000)}` : '';
      return ok(renderAnalysis(report) + warn, { counts: report.counts, findings: report.findings });
    },
  );

  server.registerTool(
    'local_report',
    {
      title: 'Local reliability report',
      description: 'Per-test flake rates (Beta-Binomial, 90% interval), runs, failures, CI minutes lost and advice from the local history or the data branch, as Markdown, JSON, or a PDF file written in the project.',
      inputSchema: { history: z.enum(['local', 'data-branch']).optional(), format: z.enum(['markdown', 'json', 'pdf']).optional(), out: z.string().max(300).optional().describe('PDF path (default flakeprint-report.pdf)') },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async (a) => {
      if (a.format === 'pdf') {
        const r = await cli(['report', '--format', 'pdf', '--out', a.out ?? 'flakeprint-report.pdf', ...histFlags(a.history)]);
        return r.code === 0 ? ok(r.stdout.trim()) : cliError('flakeprint report', r);
      }
      const r = await cli(['report', '--format', 'json', ...histFlags(a.history)]);
      if (r.code !== 0) return cliError('flakeprint report', r);
      const rows = JSON.parse(r.stdout || '[]') as Row[];
      if (a.format === 'json') return ok(`${rows.length} tests.`, { tests: rows });
      const by = (h: string) => rows.filter((x) => x.health === h);
      const md = [
        `# Flakeprint reliability report — ${cwd}`,
        '',
        `${rows.length} tests: ${by('flaky').length} flaky, ${by('broken').length} broken, ${by('recovered').length} recovered, ${by('healthy').length} healthy. From recorded attempts only.`,
        '',
        `## Flaky (${by('flaky').length})`,
        '',
        testsTable(by('flaky')),
        '',
        `## Broken (${by('broken').length})`,
        '',
        testsTable(by('broken')),
        '',
        '## Most CI time lost',
        '',
        testsTable([...rows].filter((x) => Number(x.failures) > 0).sort((x, y) => Number(y.ciMinutesLost) - Number(x.ciMinutesLost)), 10),
      ].join('\n');
      return ok(rows.length ? md : 'No local history yet. Record attempts with run_tests (record: true) or `flakeprint record`, or use history: "data-branch".');
    },
  );

  if (o.allowRun) {
    server.registerTool(
      'run_tests',
      {
        title: 'Run tests (retry or stress)',
        description: `Run a test command in ${cwd} and collect flaky-test evidence. mode "stress" runs it N times per environment (env var values, Docker images, CPU limits) in isolated copies of the project; mode "retry" runs it once and re-runs only failed tests the policy allows, keeping original failures as evidence (needs framework). The command must write JUnit/CTRF reports (results glob). Executes on this machine: only use the command the user asked for.`,
        inputSchema: {
          command: z.string().min(1).max(1000).describe('Test command, e.g. "npx vitest run --reporter=junit --outputFile=reports/junit.xml"'),
          mode: z.enum(['stress', 'retry']).describe('stress = repeat across environments; retry = run once, re-run failures'),
          runs: z.number().int().min(1).max(50).optional().describe('stress: runs per environment (default 5)'),
          env: z.array(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*=.*$/)).max(20).optional().describe('stress: KEY=VALUE; several values of one key form a matrix, e.g. ["TZ=UTC","TZ=Asia/Kolkata"]'),
          images: z.array(z.string().min(1).max(200)).max(10).optional().describe('stress: Docker images, e.g. ["node:22-alpine","node:24-alpine"] (needs Docker)'),
          cpus: z.array(z.string().regex(/^\d+(\.\d+)?$/)).max(5).optional().describe('stress: Docker CPU limits'),
          framework: z.enum(['pytest', 'vitest', 'jest', 'go', 'playwright', 'custom']).optional().describe('retry: how to re-run single tests'),
          results: z.array(z.string().min(1).max(300)).max(20).optional().describe('Report globs (default **/junit*.xml, **/TEST-*.xml)'),
          record: z.boolean().optional().describe('stress: store each run in .flakeprint/history'),
          timeoutMinutes: z.number().int().min(1).max(120).optional().describe('Default 20'),
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      },
      async (a) => {
        const started = Date.now();
        const results = (a.results ?? []).flatMap((g) => ['--results', g]);
        const timeout = (a.timeoutMinutes ?? 20) * 60_000;
        if (a.mode === 'stress') {
          const args = ['stress', '--runs', String(a.runs ?? 5), ...(a.env ?? []).flatMap((e) => ['--env', e]), ...(a.images ?? []).flatMap((i) => ['--image', i]), ...(a.cpus ?? []).flatMap((c) => ['--cpus', c]), ...results, ...(a.record ? ['--record'] : []), '--', a.command];
          const r = await cli(args, timeout);
          const rep = await freshJson(join(cwd, '.flakeprint/stress-report.json'), started);
          if (!rep || (r.code !== 0 && r.code !== 2)) return cliError('flakeprint stress', r);
          return ok(`${r.stdout.trim()}\n\n${renderAnalysis(rep.report as AnalysisReport)}`, { environments: rep.environments, runs: rep.runs, counts: rep.report.counts, findings: rep.report.findings, environmentDependent: rep.environmentDependent });
        }
        if (!a.framework) return fail('mode "retry" needs framework (pytest, vitest, jest, go, playwright or custom)');
        const shell = process.platform === 'win32' ? ['cmd', '/d', '/s', '/c', a.command] : ['sh', '-c', a.command];
        const r = await cli(['retry', '--framework', a.framework, ...results, '--', ...shell], timeout);
        const summary = await freshJson(join(cwd, '.flakeprint/retry/summary.json'), started);
        const lines = r.stdout.split('\n').filter((l) => l.startsWith('flakeprint retry') || l.startsWith('merged report') || l.startsWith('All failures'));
        return ok(`Exit ${r.code}${r.timedOut ? ' (timed out)' : ''}.\n${lines.join('\n') || tail(r.stdout, 2000)}${r.stderr.trim() ? `\n\nstderr (tail):\n${tail(r.stderr, 2000)}` : ''}\n\nNext: analyze_local_reports to classify the merged report.`, summary ?? { exitCode: r.code });
      },
    );
  }

  server.registerTool(
    'doctor',
    { title: 'Check the setup', description: 'Health check of the local Flakeprint setup: Node, git, CI provider, test reports, .flakeprint.yml, quarantine file, workflows and the data branch.', inputSchema: {}, annotations: { readOnlyHint: true, openWorldHint: true } },
    async () => {
      const r = await cli(['doctor'], 60_000);
      return ok('```\n' + r.stdout.trim() + '\n```' + (r.code ? '\n\nSome checks failed.' : ''));
    },
  );

  server.registerTool(
    'setup_workflow',
    { title: 'Workflow step to add', description: 'The GitHub Actions step that adds Flakeprint after the test step of this repository (detects the test job and framework).', inputSchema: {}, annotations: { readOnlyHint: true, openWorldHint: false } },
    async () => {
      const r = await cli(['init'], 30_000);
      return r.code === 0 ? ok('```yaml\n' + r.stdout.trim() + '\n```') : cliError('flakeprint init', r);
    },
  );

  server.registerTool(
    'propose_quarantine',
    { title: 'Propose quarantine entries', description: 'Tests that qualify for quarantine (same-commit FAIL→PASS on at least 2 commits), as .flakeprint/quarantine.yml entries to review. Nothing is written.', inputSchema: { history: z.enum(['local', 'data-branch']).optional() }, annotations: { readOnlyHint: true, openWorldHint: false } },
    async (a) => {
      const r = await cli(['quarantine', 'propose', ...histFlags(a.history)]);
      return r.code === 0 ? ok(r.stdout.startsWith('no test') ? r.stdout.trim() : '```yaml\n' + r.stdout.trim() + '\n```\nSet owner and approver, then open a PR.') : cliError('flakeprint quarantine propose', r);
    },
  );

  return server;
}

/** Serve over stdio until the client disconnects. */
export async function serveMcp(o: McpOptions): Promise<number> {
  const server = localServer(o);
  const transport = new StdioServerTransport();
  const closed = new Promise<void>((r) => {
    transport.onclose = () => r();
    process.stdin.on('end', () => r());
  });
  await server.connect(transport);
  process.stderr.write(`flakeprint mcp: serving ${resolve(o.cwd)} over stdio${o.backend ? ` (backend ${o.backend})` : ''}${o.allowRun ? '' : ' (running tests disabled)'}\n`);
  await closed;
  await server.close();
  return 0;
}
