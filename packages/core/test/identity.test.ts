import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { assignIdentities, buildIdentity, normalizeName, normalizePath, splitParams } from '../src/index.ts';
import type { ParsedTestCase } from '../src/index.ts';

const tc = (p: Partial<ParsedTestCase>): ParsedTestCase => ({ suitePath: [], classname: 'C', name: 't', durationMs: 0, outcome: 'passed', reruns: [], properties: {}, ...p });

describe('normalizePath', () => {
  it.each([
    ['/home/runner/work/app/app/tests/a.py', 'tests/a.py'],
    ['D:\\a\\app\\app\\tests\\a.py', 'tests/a.py'],
    ['/Users/runner/work/app/app/tests/a.py', 'tests/a.py'],
    ['/__w/app/app/tests/a.py', 'tests/a.py'],
    ['./tests//a.py', 'tests/a.py'],
    ['tests/sub/../a.py', 'tests/a.py'],
    ['file:///home/runner/work/app/app/tests/a.py', 'tests/a.py'],
    ['', ''],
  ])('%s → %s', (input, out) => expect(normalizePath(input)).toBe(out));

  it('strips an explicit workspace', () => {
    expect(normalizePath('/srv/ci/build/tests/a.py', '/srv/ci/build/')).toBe('tests/a.py');
  });
});

describe('names and params', () => {
  it('collapses whitespace and drops trailing durations', () => {
    expect(normalizeName('  a   b (12 ms)')).toBe('a b');
    expect(normalizeName('renders (1.5s)')).toBe('renders');
  });
  it('splits pytest parameters', () => {
    expect(splitParams('test_x[1-a]')).toEqual({ base: 'test_x', params: '[1-a]' });
    expect(splitParams('test_x')).toEqual({ base: 'test_x' });
  });
});

const seg = fc.stringMatching(/^[a-zA-Z0-9_-]{1,8}$/);
const relPath = fc.array(seg, { minLength: 1, maxLength: 4 }).map((s) => s.join('/') + '.py');
const name = fc.string({ minLength: 1, maxLength: 30 }).filter((s) => s.trim().length > 0);

describe('identity properties', () => {
  it('normalisation is idempotent', () => {
    fc.assert(fc.property(relPath, name, (p, n) => {
      expect(normalizePath(normalizePath(p))).toBe(normalizePath(p));
      expect(normalizeName(normalizeName(n))).toBe(normalizeName(n));
    }));
  });

  it('same test → same id on Linux, macOS, Windows and container runners', () => {
    fc.assert(fc.property(relPath, seg, name, (p, repo, n) => {
      const variants = [
        `/home/runner/work/${repo}/${repo}/${p}`,
        `/Users/runner/work/${repo}/${repo}/${p}`,
        `D:\\a\\${repo}\\${repo}\\${p.replace(/\//g, '\\')}`,
        `/__w/${repo}/${repo}/${p}`,
        `./${p}`,
      ];
      const ids = new Set(variants.map((f) => buildIdentity(tc({ file: f, name: n })).testId));
      expect(ids.size).toBe(1);
    }));
  });

  it('whitespace differences never change the id', () => {
    fc.assert(fc.property(name, (n) => {
      const a = buildIdentity(tc({ name: n })).testId;
      const b = buildIdentity(tc({ name: `  ${n.replace(/ /g, '   ')}\t` })).testId;
      expect(a).toBe(b);
    }));
  });

  it('assignIdentities always yields unique ids and is deterministic', () => {
    fc.assert(fc.property(fc.array(fc.record({ name: fc.constantFrom('a', 'b', 'c'), suite: fc.constantFrom('s1', 's2'), host: fc.constantFrom('h1', 'h2', undefined) }), { maxLength: 20 }), (rows) => {
      const cases = rows.map((r) => tc({ name: r.name, suitePath: [r.suite], ...(r.host ? { suiteHostname: r.host } : {}) }));
      const ids = assignIdentities(cases).map((i) => i.testId);
      expect(new Set(ids).size).toBe(ids.length);
      expect(assignIdentities(cases).map((i) => i.testId)).toEqual(ids);
    }));
  });
});
