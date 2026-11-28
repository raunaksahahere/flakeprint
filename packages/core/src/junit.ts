import { XMLParser } from 'fast-xml-parser';
import type { InReportRerun, Outcome, ParsedReport, ParsedTestCase } from './types.ts';

/** Elements that may repeat and must always be arrays. */
const ARRAY_TAGS = new Set([
  'testsuite',
  'testcase',
  'failure',
  'error',
  'skipped',
  'property',
  'flakyFailure',
  'flakyError',
  'rerunFailure',
  'rerunError',
]);

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  // fast-xml-parser never resolves external entities (no XXE); only the 5 XML entities + numeric refs.
  processEntities: true,
  // Also decodes numeric character references (&#10;) — used by pytest/node for newlines in attributes.
  htmlEntities: true,
  isArray: (name) => ARRAY_TAGS.has(name),
});

type Node = Record<string, unknown>;

function attr(node: Node, name: string): string | undefined {
  const v = node[`@_${name}`];
  return v === undefined || v === null ? undefined : String(v);
}

function text(node: unknown): string | undefined {
  if (node === undefined || node === null) return undefined;
  if (typeof node === 'string') return node || undefined;
  if (typeof node === 'object') {
    const t = (node as Node)['#text'];
    return t === undefined ? undefined : String(t) || undefined;
  }
  return String(node);
}

function arr(node: Node, key: string): Node[] {
  const v = node[key];
  if (v === undefined || v === null) return [];
  const list = Array.isArray(v) ? v : [v];
  // `<skipped/>` parses as '' — normalise to an empty object so presence is detectable.
  return list.map((x) => (typeof x === 'object' && x !== null ? (x as Node) : ({ '#text': x } as Node)));
}

function seconds(v: string | undefined): number {
  if (!v) return 0;
  const n = Number.parseFloat(v.replace(/,/g, ''));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1000) : 0;
}

function parseCase(tc: Node, suitePath: string[], suiteHostname: string | undefined, suiteFile: string | undefined, warnings: string[]): ParsedTestCase | undefined {
  const name = attr(tc, 'name')?.trim();
  if (!name) {
    warnings.push(`testcase without a name in suite "${suitePath.join(' > ')}" was ignored`);
    return undefined;
  }
  const failures = arr(tc, 'failure');
  const errors = arr(tc, 'error');
  const skipped = arr(tc, 'skipped');

  let outcome: Outcome = 'passed';
  let el: Node | undefined;
  if (failures.length) {
    outcome = 'failed';
    el = failures[0];
  } else if (errors.length) {
    outcome = 'error';
    el = errors[0];
  } else if (skipped.length) {
    outcome = 'skipped';
    el = skipped[0];
  }

  const reruns: InReportRerun[] = [];
  const pushReruns = (tag: string, kind: InReportRerun['kind'], o: InReportRerun['outcome']) => {
    for (const r of arr(tc, tag)) {
      const rr: InReportRerun = { kind, outcome: o };
      const m = attr(r, 'message');
      const t = attr(r, 'type');
      const d = text(r['stackTrace']) ?? text(r);
      if (m) rr.message = m;
      if (t) rr.type = t;
      if (d) rr.details = d;
      reruns.push(rr);
    }
  };
  pushReruns('flakyFailure', 'flaky', 'failed');
  pushReruns('flakyError', 'flaky', 'error');
  pushReruns('rerunFailure', 'rerun', 'failed');
  pushReruns('rerunError', 'rerun', 'error');

  const properties: Record<string, string> = {};
  const propsNode = tc['properties'];
  if (propsNode && typeof propsNode === 'object') {
    for (const p of arr(propsNode as Node, 'property')) {
      const k = attr(p, 'name');
      if (k) properties[k] = attr(p, 'value') ?? text(p) ?? '';
    }
  }

  const out: ParsedTestCase = {
    suitePath,
    classname: (attr(tc, 'classname') ?? attr(tc, 'class') ?? '').trim(),
    name,
    durationMs: seconds(attr(tc, 'time')),
    outcome,
    reruns,
    properties,
  };
  if (suiteHostname) out.suiteHostname = suiteHostname;
  const file = attr(tc, 'file') ?? attr(tc, 'filepath') ?? suiteFile;
  if (file) out.file = file;
  const line = attr(tc, 'line');
  if (line && /^\d+$/.test(line)) out.line = Number(line);
  if (el && outcome !== 'passed') {
    const m = attr(el, 'message');
    const d = text(el);
    const t = attr(el, 'type');
    if (m) out.message = m;
    if (d) out.details = d;
    if (t) out.failureType = t;
    if (!out.message && d) out.message = d.split('\n', 1)[0];
  }
  return out;
}

function walkSuite(suite: Node, parents: string[], cases: ParsedTestCase[], warnings: string[]) {
  const name = (attr(suite, 'name') ?? '').trim();
  const path = name ? [...parents, name] : parents;
  const hostname = attr(suite, 'hostname');
  const file = attr(suite, 'file') ?? attr(suite, 'filepath');
  for (const tc of arr(suite, 'testcase')) {
    const c = parseCase(tc, path, hostname, file, warnings);
    if (c) cases.push(c);
  }
  for (const child of arr(suite, 'testsuite')) walkSuite(child, path, cases, warnings);
}

/**
 * Parse a JUnit XML document. Supports `<testsuites>` roots, bare `<testsuite>` roots, nested
 * suites, Surefire rerun elements and the attribute variants used by pytest, jest-junit, vitest,
 * go-junit-report, gotestsum and Playwright.
 */
export function parseJUnitXml(xml: string, source?: string): ParsedReport {
  const warnings: string[] = [];
  const cases: ParsedTestCase[] = [];
  let doc: Node;
  try {
    doc = parser.parse(xml, true) as Node;
  } catch (e) {
    throw new Error(`Invalid JUnit XML${source ? ` in ${source}` : ''}: ${(e as Error).message}`);
  }
  const roots = doc['testsuites'];
  if (roots !== undefined) {
    const rootNode = (Array.isArray(roots) ? roots[0] : roots) as Node | string;
    if (rootNode && typeof rootNode === 'object') {
      for (const s of arr(rootNode, 'testsuite')) walkSuite(s, [], cases, warnings);
      // Some reporters put testcases directly under <testsuites>.
      for (const tc of arr(rootNode, 'testcase')) {
        const c = parseCase(tc, [], undefined, undefined, warnings);
        if (c) cases.push(c);
      }
    }
  } else if (doc['testsuite'] !== undefined) {
    for (const s of arr(doc, 'testsuite')) walkSuite(s, [], cases, warnings);
  } else {
    throw new Error(`Not a JUnit XML report${source ? `: ${source}` : ''} (no <testsuites> or <testsuite> root)`);
  }
  const report: ParsedReport = { cases, warnings };
  if (source) report.source = source;
  return report;
}
