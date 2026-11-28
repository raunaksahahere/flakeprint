import { shortHash } from './hash.ts';
import type { ParsedTestCase } from './types.ts';

/**
 * CI workspace prefixes that differ between runners but not between test runs.
 * GitHub Linux/macOS/Windows runners, GitLab, Buildkite, Jenkins, and generic home dirs.
 */
const WORKSPACE_PREFIXES: RegExp[] = [
  /^\/home\/runner\/work\/[^/]+\/[^/]+\//, // GitHub Linux
  /^\/Users\/runner\/work\/[^/]+\/[^/]+\//, // GitHub macOS
  /^[a-zA-Z]:\/a\/[^/]+\/[^/]+\//, // GitHub Windows (D:\a\repo\repo\)
  /^\/__w\/[^/]+\/[^/]+\//, // GitHub container jobs
  /^\/builds\/[^/]+\/[^/]+\//, // GitLab
  /^\/var\/lib\/buildkite-agent\/builds\/[^/]+\/[^/]+\/[^/]+\//,
  /^\/var\/jenkins_home\/workspace\/[^/]+\//,
];

/** Normalise a file path so the same file has the same id on any runner/OS. */
export function normalizePath(p: string | undefined, workspace?: string): string {
  if (!p) return '';
  let s = p.trim().replace(/\\/g, '/');
  if (s.startsWith('file://')) s = s.slice('file://'.length);
  if (workspace) {
    const ws = workspace.replace(/\\/g, '/').replace(/\/+$/, '') + '/';
    if (s.startsWith(ws)) s = s.slice(ws.length);
  }
  for (const re of WORKSPACE_PREFIXES) s = s.replace(re, '');
  s = s.replace(/\/{2,}/g, '/');
  // Resolve "." and ".." segments lexically.
  const parts: string[] = [];
  for (const seg of s.split('/')) {
    if (seg === '.' || seg === '') continue;
    if (seg === '..' && parts.length && parts[parts.length - 1] !== '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
}

function collapse(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

/** Values that change between runs even though the test is the same (memory addresses, durations). */
function stabilize(s: string): string {
  return s
    .replace(/\bat 0x[0-9a-fA-F]+\b/g, 'at 0x?')
    .replace(/\b0x[0-9a-fA-F]{6,}\b/g, '0x?')
    .replace(/\s+\(\d+(?:\.\d+)?\s?m?s\)$/, '');
}

export function normalizeName(name: string): string {
  return stabilize(collapse(name));
}

/** Splits a trailing parameter list, e.g. pytest `test_add[1-2-3]` or JUnit 5 `test(int)[1]`. */
export function splitParams(name: string): { base: string; params?: string } {
  const m = /^(.*?)(\[.*\])$/.exec(name);
  if (m && m[1]) return { base: m[1], params: m[2]! };
  return { base: name };
}

export interface Identity {
  testId: string;
  idHash: string;
  file: string;
  classname: string;
  name: string;
  suite: string;
  params?: string;
}

export function buildIdentity(c: ParsedTestCase, workspace?: string): Identity {
  const file = normalizePath(c.file, workspace);
  const classname = normalizeName(c.classname);
  const name = normalizeName(c.name);
  const suite = c.suitePath.map(collapse).join(' > ');
  const testId = `${file}::${classname}::${name}`;
  const id: Identity = { testId, idHash: shortHash(testId, 16), file, classname, name, suite };
  const { params } = splitParams(name);
  if (params) id.params = params;
  return id;
}

/**
 * Assign identities to all cases of one attempt (all report files). When two cases collide on the
 * same id (e.g. Playwright projects, the same test reported twice), disambiguate deterministically:
 * first with the suite path, then with the suite hostname, then with an ordinal.
 */
export function assignIdentities(cases: ParsedTestCase[], workspace?: string): Identity[] {
  const ids = cases.map((c) => buildIdentity(c, workspace));
  const rekey = (i: number, suffix: string) => {
    const id = ids[i]!;
    id.testId = `${id.testId}::${suffix}`;
    id.idHash = shortHash(id.testId, 16);
  };
  const collisions = () => {
    const seen = new Map<string, number[]>();
    ids.forEach((id, i) => {
      const list = seen.get(id.testId) ?? [];
      list.push(i);
      seen.set(id.testId, list);
    });
    return [...seen.values()].filter((l) => l.length > 1);
  };
  for (const group of collisions()) {
    const suites = new Set(group.map((i) => ids[i]!.suite));
    if (suites.size > 1) for (const i of group) rekey(i, `[suite=${ids[i]!.suite}]`);
  }
  for (const group of collisions()) {
    const hosts = new Set(group.map((i) => cases[i]!.suiteHostname ?? ''));
    if (hosts.size > 1) for (const i of group) rekey(i, `[host=${cases[i]!.suiteHostname ?? ''}]`);
  }
  for (const group of collisions()) group.forEach((i, n) => n > 0 && rekey(i, `#${n + 1}`));
  return ids;
}
