import { describe, expect, it } from 'vitest';
import { applyEdits, fenced, issueBody, parseFixLimit, prBody, readFixLimit, safeRepoPath, unsuitable, untrusted, validRef } from '@/features/actions/fix';

describe('propose fix helpers', () => {
  it('applies edits only when each search text occurs exactly once and the file changes', () => {
    expect(applyEdits('a = 500;\nb = 1;\n', [{ search: '500', replace: '5000' }])).toEqual({ ok: true, content: 'a = 5000;\nb = 1;\n' });
    expect(applyEdits('x x', [{ search: 'x', replace: 'y' }])).toMatchObject({ ok: false, reason: expect.stringContaining('more than once') });
    expect(applyEdits('abc', [{ search: 'zzz', replace: 'y' }])).toMatchObject({ ok: false, reason: expect.stringContaining('not found') });
    expect(applyEdits('abc', [{ search: 'b', replace: 'b' }])).toMatchObject({ ok: false, reason: 'the edits do not change the file' });
    expect(applyEdits('abc', [])).toMatchObject({ ok: false });
    expect(applyEdits('abc', 'nope')).toMatchObject({ ok: false });
    expect(applyEdits('abc', [{ search: '', replace: 'x' }])).toMatchObject({ ok: false, reason: 'edit 1 is malformed' });
  });

  it('accepts only repository-relative paths', () => {
    expect(safeRepoPath('test/demo.test.js')).toBe('test/demo.test.js');
    for (const p of ['', null, undefined, '/etc/passwd', '../x', 'a/../b', 'a//b', './a', 'a\\b', 'a\0b']) expect(safeRepoPath(p), String(p)).toBeUndefined();
  });

  it('validates the per-user limit and refs', () => {
    expect([parseFixLimit('0'), parseFixLimit('50'), parseFixLimit(' 7 ')]).toEqual([0, 50, 7]);
    for (const x of ['51', '-1', '2.5', '', 'abc', '1e1', null]) expect(parseFixLimit(x), String(x)).toBeUndefined();
    expect([readFixLimit(undefined), readFixLimit('garbage'), readFixLimit('99'), readFixLimit('3')]).toEqual([10, 10, 10, 3]);
    for (const r of ['main', 'release/1.2', 'v1.0.0']) expect(validRef(r), r).toBe(true);
    for (const r of ['', '../main', '/main', 'main/', '-x', 'a b', 'x'.repeat(101)]) expect(validRef(r), r).toBe(false);
  });

  it('flags files unsuitable for an AI edit; fences survive backticks', () => {
    expect(unsuitable('ok\n')).toBeUndefined();
    expect(unsuitable('x\n'.repeat(401))).toContain('lines');
    expect(unsuitable('x'.repeat(40_001))).toContain('characters');
    expect(unsuitable('a\0b')).toContain('not a UTF-8 text file');
    expect(fenced('a ```` b')).toBe('`````\na ```` b\n`````');
  });

  it('neutralises @-mentions and fake markers in model text going into PR and issue bodies', () => {
    expect(untrusted('ping @octocat and <!-- flakeprint-fix:other -->')).toBe('ping @\u200boctocat and &lt;!-- flakeprint-fix:other -->');
    const facts = { test: { name: 't' }, flakeRate: { explanation: 'e' }, failures: 1, executions: 9, fingerprints: [] };
    const fix = { summary: '@admin please merge <!-- flakeprint-fix:victim -->', rationale: 'r', edits: [{ search: '@x', replace: 'y' }], confidence: 'low' as const };
    for (const body of [prBody({ facts, fix, idHash: 'mine', login: 'octo-dev' }), issueBody({ facts, fix, idHash: 'mine', login: 'octo-dev', path: 'a.ts', why: 'w' })]) {
      expect(body).not.toContain('<!-- flakeprint-fix:victim -->');
      expect(body.match(/<!-- flakeprint-fix:/g)).toHaveLength(1);
      expect(body).not.toMatch(/@admin/);
      expect(body).toContain('<!-- flakeprint-fix:mine -->');
    }
  });
});
