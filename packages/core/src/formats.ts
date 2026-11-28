import { XMLParser } from 'fast-xml-parser';
import { parseJUnitXml } from './junit.ts';
import type { Outcome, ParsedReport, ParsedTestCase } from './types.ts';

/**
 * Native report formats beyond JUnit XML. Each parser returns the same ParsedReport, so identity,
 * redaction, fingerprints and classification are identical whatever the runner.
 */
export type ReportFormat = 'junit' | 'ctrf' | 'go-json' | 'trx' | 'nunit' | 'xunit' | 'testng' | 'cucumber' | 'robot' | 'mocha-json';

const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', textNodeName: '#text', parseTagValue: false, parseAttributeValue: false, trimValues: true, processEntities: true, htmlEntities: true });

type N = Record<string, unknown>;
const arr = (v: unknown): N[] => (v === undefined || v === null ? [] : (Array.isArray(v) ? v : [v]).map((x) => (typeof x === 'object' && x !== null ? (x as N) : ({ '#text': x } as N))));
const at = (n: N | undefined, k: string): string | undefined => (n && n[`@_${k}`] !== undefined ? String(n[`@_${k}`]) : undefined);
const txt = (v: unknown): string | undefined => {
  if (v === undefined || v === null) return undefined;
  if (typeof v === 'string') return v || undefined;
  if (typeof v === 'object') return txt((v as N)['#text']);
  return String(v);
};

function tc(p: Partial<ParsedTestCase> & Pick<ParsedTestCase, 'name' | 'outcome'>): ParsedTestCase {
  return { suitePath: [], classname: '', durationMs: 0, reruns: [], properties: {}, ...p };
}

const ms = (seconds: unknown) => {
  const n = Number(seconds);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1000) : 0;
};

/** Detect the format from content (and file name as a hint). */
export function detectFormat(text: string, path = ''): ReportFormat | undefined {
  const head = text.slice(0, 4000).trimStart();
  if (head.startsWith('{') || head.startsWith('[')) {
    if (/"results"\s*:\s*\{[\s\S]*"tests"\s*:/.test(head) || /"reportFormat"\s*:\s*"CTRF"/i.test(head)) return 'ctrf';
    if (/^\{"Time":|^\{"Action":/m.test(head) || /"Action"\s*:\s*"(run|pass|fail|output|skip|start)"/.test(head)) return 'go-json';
    if (/"elements"\s*:/.test(head) && /"keyword"\s*:/.test(head)) return 'cucumber';
    if (/"stats"\s*:/.test(head) && /"(passes|failures|tests)"\s*:/.test(head)) return 'mocha-json';
    return undefined;
  }
  if (/<TestRun[\s>]/.test(head) || path.endsWith('.trx')) return 'trx';
  if (/<test-run[\s>]/.test(head) || /<test-results[\s>]/.test(head)) return 'nunit';
  if (/<assemblies[\s>]|<assembly[\s>]/.test(head)) return 'xunit';
  if (/<testng-results[\s>]/.test(head)) return 'testng';
  if (/<robot[\s>]/.test(head)) return 'robot';
  if (/<testsuites?[\s>/]/.test(head)) return 'junit';
  return undefined;
}

export function parseCtrf(text: string, source?: string): ParsedReport {
  const j = JSON.parse(text) as { results?: { tests?: Array<Record<string, unknown>> } };
  const out: ParsedReport = { cases: [], warnings: [], ...(source ? { source } : {}) };
  for (const t of j.results?.tests ?? []) {
    const status = String(t.status ?? 'other');
    const outcome: Outcome = status === 'passed' ? 'passed' : status === 'failed' ? 'failed' : status === 'skipped' || status === 'pending' ? 'skipped' : 'error';
    const suite = Array.isArray(t.suite) ? (t.suite as string[]).join(' > ') : typeof t.suite === 'string' ? t.suite : '';
    const retries = Number(t.retries ?? 0);
    const c = tc({ name: String(t.name ?? ''), outcome, classname: suite, durationMs: Math.round(Number(t.duration ?? 0)), ...(t.filePath ? { file: String(t.filePath) } : {}), ...(t.message ? { message: String(t.message) } : {}), ...(t.trace ? { details: String(t.trace) } : {}) });
    // CTRF `flaky: true` + retries means it passed after failing inside the run.
    if (t.flaky === true && outcome === 'passed' && retries > 0) for (let i = 0; i < retries; i++) c.reruns.push({ kind: 'flaky', outcome: 'failed' });
    if (!c.name) out.warnings.push('test without a name skipped');
    else out.cases.push(c);
  }
  return out;
}

/** `go test -json` (test2json). Subtests become their own cases (`TestA/sub`). */
export function parseGoJson(text: string, source?: string): ParsedReport {
  const out: ParsedReport = { cases: [], warnings: [], ...(source ? { source } : {}) };
  const tests = new Map<string, { pkg: string; name: string; outcome?: Outcome; elapsed?: number; output: string[] }>();
  for (const line of text.split('\n')) {
    if (!line.trim().startsWith('{')) continue;
    let e: { Action?: string; Package?: string; Test?: string; Elapsed?: number; Output?: string };
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (!e.Test || !e.Package) continue;
    const k = `${e.Package}\0${e.Test}`;
    const t = tests.get(k) ?? { pkg: e.Package, name: e.Test, output: [] };
    if (e.Action === 'output' && e.Output && t.output.length < 200) t.output.push(e.Output);
    if (e.Action === 'pass') t.outcome = 'passed';
    if (e.Action === 'fail') t.outcome = 'failed';
    if (e.Action === 'skip') t.outcome = 'skipped';
    if (e.Elapsed !== undefined) t.elapsed = e.Elapsed;
    tests.set(k, t);
  }
  for (const t of tests.values()) {
    if (!t.outcome) {
      out.warnings.push(`${t.name}: no final result (test binary crashed or timed out)`);
      t.outcome = 'error';
    }
    const body = t.output.filter((l) => !/^(=== (RUN|PAUSE|CONT)|--- (PASS|FAIL|SKIP))/.test(l.trim())).join('');
    const failLine = t.output.find((l) => /_test\.go:\d+:/.test(l))?.trim();
    const file = /([\w./-]+_test\.go):(\d+)/.exec(failLine ?? '');
    out.cases.push(tc({ name: t.name, classname: t.pkg, outcome: t.outcome, durationMs: ms(t.elapsed), ...(file ? { file: file[1]!, line: Number(file[2]) } : {}), ...(t.outcome !== 'passed' && body ? { message: (failLine ?? body.split('\n')[0] ?? '').slice(0, 2000), details: body.slice(0, 8000) } : {}) }));
  }
  return out;
}

/** Visual Studio TRX (dotnet test --logger trx, MSTest). */
export function parseTrx(text: string, source?: string): ParsedReport {
  const doc = xml.parse(text) as N;
  const run = doc.TestRun as N;
  const out: ParsedReport = { cases: [], warnings: [], ...(source ? { source } : {}) };
  const defs = new Map<string, { className?: string; storage?: string }>();
  for (const d of arr((run?.TestDefinitions as N)?.UnitTest)) {
    const m = arr(d.TestMethod)[0];
    defs.set(at(d, 'id') ?? '', { ...(at(m, 'className') ? { className: at(m, 'className')! } : {}), ...(at(d, 'storage') ? { storage: at(d, 'storage')! } : {}) });
  }
  for (const r of arr((run?.Results as N)?.UnitTestResult)) {
    const o = (at(r, 'outcome') ?? '').toLowerCase();
    const outcome: Outcome = o === 'passed' ? 'passed' : o === 'failed' ? 'failed' : o === 'notexecuted' || o === 'inconclusive' ? 'skipped' : 'error';
    const dur = /^(\d+):(\d+):(\d+(?:\.\d+)?)$/.exec(at(r, 'duration') ?? '');
    const info = arr((arr(r.Output)[0] ?? {}).ErrorInfo)[0];
    const def = defs.get(at(r, 'testId') ?? '');
    out.cases.push(tc({ name: at(r, 'testName') ?? '', classname: def?.className ?? '', outcome, durationMs: dur ? Math.round((Number(dur[1]) * 3600 + Number(dur[2]) * 60 + Number(dur[3])) * 1000) : 0, ...(txt(info?.Message) ? { message: txt(info!.Message)! } : {}), ...(txt(info?.StackTrace) ? { details: txt(info!.StackTrace)! } : {}) }));
  }
  return out;
}

/** NUnit 3 (`<test-run>`) and NUnit 2 (`<test-results>`). */
export function parseNunit(text: string, source?: string): ParsedReport {
  const doc = xml.parse(text) as N;
  const out: ParsedReport = { cases: [], warnings: [], ...(source ? { source } : {}) };
  const walk = (n: N, path: string[]) => {
    for (const s of arr(n['test-suite'])) walk(s, [...path, at(s, 'name') ?? '']);
    for (const r of arr((n.results as N)?.['test-suite'])) walk(r, [...path, at(r, 'name') ?? '']);
    for (const c of [...arr(n['test-case']), ...arr((n.results as N)?.['test-case'])]) {
      const result = (at(c, 'result') ?? at(c, 'success') ?? '').toLowerCase();
      const executed = at(c, 'executed');
      const outcome: Outcome = executed === 'False' || result === 'skipped' || result === 'ignored' || result === 'inconclusive' ? 'skipped' : result === 'passed' || result === 'success' || result === 'true' ? 'passed' : result === 'failed' || result === 'failure' || result === 'false' ? (at(c, 'label') === 'Error' ? 'error' : 'failed') : 'error';
      const f = arr(c.failure)[0];
      const full = at(c, 'fullname') ?? at(c, 'name') ?? '';
      const name = at(c, 'name') ?? full;
      out.cases.push(tc({ name: name.includes('.') && !at(c, 'fullname') ? name.split('.').pop()! : name, classname: at(c, 'classname') ?? full.slice(0, Math.max(0, full.length - name.length - 1)), suitePath: path, outcome, durationMs: ms(at(c, 'duration') ?? at(c, 'time')), ...(txt(f?.message) ? { message: txt(f!.message)! } : {}), ...(txt(f?.['stack-trace']) ? { details: txt(f!['stack-trace'])! } : {}) }));
    }
  };
  walk((doc['test-run'] ?? doc['test-results']) as N, []);
  return out;
}

/** xUnit.net v2 XML. */
export function parseXunit(text: string, source?: string): ParsedReport {
  const doc = xml.parse(text) as N;
  const out: ParsedReport = { cases: [], warnings: [], ...(source ? { source } : {}) };
  const assemblies = arr((doc.assemblies as N)?.assembly ?? doc.assembly);
  for (const a of assemblies)
    for (const col of arr(a.collection))
      for (const t of arr(col.test)) {
        const r = at(t, 'result');
        const outcome: Outcome = r === 'Pass' ? 'passed' : r === 'Fail' ? 'failed' : r === 'Skip' ? 'skipped' : 'error';
        const f = arr(t.failure)[0];
        const type = at(t, 'type') ?? '';
        const name = at(t, 'method') ?? at(t, 'name') ?? '';
        out.cases.push(tc({ name: at(t, 'name')?.startsWith(type + '.') ? at(t, 'name')!.slice(type.length + 1) : name, classname: type, suitePath: [at(a, 'name') ?? ''], outcome, durationMs: ms(at(t, 'time')), ...(txt(f?.message) ? { message: txt(f!.message)! } : {}), ...(txt(f?.['stack-trace']) ? { details: txt(f!['stack-trace'])! } : {}), ...(outcome === 'skipped' && txt(t.reason) ? { message: txt(t.reason)! } : {}) }));
      }
  return out;
}

/** TestNG testng-results.xml. Configuration methods are ignored. */
export function parseTestng(text: string, source?: string): ParsedReport {
  const doc = xml.parse(text) as N;
  const out: ParsedReport = { cases: [], warnings: [], ...(source ? { source } : {}) };
  for (const s of arr((doc['testng-results'] as N)?.suite))
    for (const t of arr(s.test))
      for (const cls of arr(t.class))
        for (const m of arr(cls['test-method'])) {
          if (at(m, 'is-config') === 'true') continue;
          const st = at(m, 'status');
          const outcome: Outcome = st === 'PASS' ? 'passed' : st === 'FAIL' ? 'failed' : st === 'SKIP' ? 'skipped' : 'error';
          const ex = arr(m.exception)[0];
          out.cases.push(tc({ name: at(m, 'name') ?? '', classname: at(cls, 'name') ?? '', suitePath: [at(s, 'name') ?? '', at(t, 'name') ?? ''], outcome, durationMs: Math.round(Number(at(m, 'duration-ms') ?? 0)), ...(txt(ex?.message) ? { message: txt(ex!.message)! } : ex ? { message: at(ex, 'class') ?? 'exception' } : {}), ...(txt(ex?.['full-stacktrace']) ? { details: txt(ex!['full-stacktrace'])! } : {}) }));
        }
  return out;
}

/** Cucumber JSON: one case per scenario; a scenario fails if any step fails. */
export function parseCucumber(text: string, source?: string): ParsedReport {
  const features = JSON.parse(text) as Array<{ uri?: string; name?: string; elements?: Array<{ name?: string; type?: string; line?: number; steps?: Array<{ result?: { status?: string; duration?: number; error_message?: string } }> }> }>;
  const out: ParsedReport = { cases: [], warnings: [], ...(source ? { source } : {}) };
  for (const f of features)
    for (const e of f.elements ?? []) {
      if (e.type === 'background') continue;
      const steps = e.steps ?? [];
      const failed = steps.find((s) => s.result?.status === 'failed');
      const allSkipped = steps.length > 0 && steps.every((s) => ['skipped', 'pending', 'undefined'].includes(s.result?.status ?? ''));
      out.cases.push(tc({ name: e.name ?? '', classname: f.name ?? '', ...(f.uri ? { file: f.uri } : {}), ...(e.line ? { line: e.line } : {}), outcome: failed ? 'failed' : allSkipped ? 'skipped' : 'passed', durationMs: Math.round(steps.reduce((t, s) => t + (s.result?.duration ?? 0), 0) / 1e6), ...(failed?.result?.error_message ? { message: failed.result.error_message.split('\n')[0]!, details: failed.result.error_message } : {}) }));
    }
  return out;
}

/** Robot Framework output.xml. */
export function parseRobot(text: string, source?: string): ParsedReport {
  const doc = xml.parse(text) as N;
  const out: ParsedReport = { cases: [], warnings: [], ...(source ? { source } : {}) };
  const robotTime = (s?: string) => {
    const m = /^(\d{4})(\d{2})(\d{2}) (\d{2}):(\d{2}):(\d{2})\.(\d{3})$/.exec(s ?? '');
    return m ? Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!, +m[7]!) : s ? Date.parse(s) : NaN;
  };
  const walk = (s: N, path: string[]) => {
    const here = [...path, at(s, 'name') ?? ''];
    for (const t of arr(s.test)) {
      const st = arr(t.status)[0];
      const v = at(st, 'status');
      const start = robotTime(at(st, 'starttime') ?? at(st, 'start'));
      const end = robotTime(at(st, 'endtime'));
      const elapsed = at(st, 'elapsed');
      const outcome: Outcome = v === 'PASS' ? 'passed' : v === 'FAIL' ? 'failed' : v === 'SKIP' || v === 'NOT RUN' ? 'skipped' : 'error';
      out.cases.push(tc({ name: at(t, 'name') ?? '', classname: here.filter(Boolean).join('.'), suitePath: here, ...(at(s, 'source') ? { file: at(s, 'source')! } : {}), outcome, durationMs: elapsed ? ms(elapsed) : Number.isFinite(end - start) ? end - start : 0, ...(outcome !== 'passed' && txt(st) ? { message: txt(st)! } : {}) }));
    }
    for (const c of arr(s.suite)) walk(c, here);
  };
  for (const s of arr((doc.robot as N)?.suite)) walk(s, []);
  return out;
}

/** Mocha `--reporter json`. */
export function parseMochaJson(text: string, source?: string): ParsedReport {
  const j = JSON.parse(text) as { tests?: Array<{ title?: string; fullTitle?: string; file?: string; duration?: number; err?: { message?: string; stack?: string }; pending?: boolean; state?: string }>; pending?: unknown[] };
  const out: ParsedReport = { cases: [], warnings: [], ...(source ? { source } : {}) };
  for (const t of j.tests ?? []) {
    const failed = t.err && Object.keys(t.err).length > 0;
    const title = t.title ?? '';
    const full = t.fullTitle ?? title;
    out.cases.push(tc({ name: title, classname: full.endsWith(title) ? full.slice(0, full.length - title.length).trim() : '', ...(t.file ? { file: t.file } : {}), outcome: t.pending || t.state === 'pending' ? 'skipped' : failed ? 'failed' : 'passed', durationMs: Math.round(t.duration ?? 0), ...(failed && t.err?.message ? { message: t.err.message } : {}), ...(failed && t.err?.stack ? { details: t.err.stack } : {}) }));
  }
  return out;
}

/** Parse any supported report. Unknown content falls back to the JUnit parser (which reports why). */
export function parseReport(text: string, source?: string, format?: ReportFormat): ParsedReport & { format: ReportFormat } {
  const f = format ?? detectFormat(text, source ?? '') ?? 'junit';
  const p = { ctrf: parseCtrf, 'go-json': parseGoJson, trx: parseTrx, nunit: parseNunit, xunit: parseXunit, testng: parseTestng, cucumber: parseCucumber, robot: parseRobot, 'mocha-json': parseMochaJson, junit: parseJUnitXml }[f];
  return { ...p(text, source), format: f };
}
