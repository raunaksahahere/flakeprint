import { describe, expect, it } from 'vitest';
import { errorFingerprint, failureKind, hammingDistance, normalizeErrorText, redact, sanitizeDetails, simhash } from '../src/index.ts';

describe('redact', () => {
  it.each([
    ['token ghp_0123456789abcdefghijklmnopqrstuvwxyzAB', 'ghp_'],
    ['github_pat_11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyz', 'github_pat_11'],
    ['AKIAIOSFODNN7EXAMPLE', 'AKIAIOSFODNN7EXAMPLE'],
    ['eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U', 'eyJhbGci'],
    ['Authorization: Bearer abc.def-ghi_jkl012345', 'abc.def'],
    ['DB_PASSWORD=supersecret123', 'supersecret123'],
    ['{"api_key": "k-123456789"}', 'k-123456789'],
    ['https://user:pa55word@example.com/x', 'pa55word'],
    ['-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----', 'MIIabc'],
  ])('%s', (input, secret) => {
    const out = redact(input);
    expect(out).not.toContain(secret);
    expect(out).toContain('[REDACTED]');
  });

  it('redacts caller-provided literal values', () => {
    expect(redact('value is s3cr3t-value here', ['s3cr3t-value'])).toBe('value is [REDACTED] here');
  });

  it('leaves ordinary assertion text alone', () => {
    expect(redact('expected 4 to equal 5')).toBe('expected 4 to equal 5');
  });

  it('truncates long stacks', () => {
    const s = sanitizeDetails(Array.from({ length: 100 }, (_, i) => `at frame${i}`).join('\n'))!;
    expect(s.split('\n').length).toBeLessThanOrEqual(41);
    expect(s).toContain('more lines');
  });
});

describe('fingerprint', () => {
  it('ignores numbers, temp paths, addresses, uuids, timestamps and workspace prefixes', () => {
    const a = errorFingerprint(
      'Timeout after 5003ms at 2026-11-03T10:00:01Z (req 3f2b8c1e-1d2a-4b3c-9d8e-0123456789ab)',
      'at fn (/home/runner/work/app/app/src/x.ts:12:5)\nobject 0x7ffee4b2c9a0 in /tmp/pytest-of-runner/pytest-12/test0/file.txt',
    );
    const b = errorFingerprint(
      'Timeout after 5120ms at 2026-11-04T11:22:33Z (req 9a8b7c6d-1111-2222-3333-444455556666)',
      'at fn (D:\\a\\app\\app\\src\\x.ts:14:9)\nobject 0x10a2b3c4d5e6 in /tmp/pytest-of-runner/pytest-99/test3/file.txt',
    );
    expect(a).toBe(b);
  });

  it('different failures get different fingerprints', () => {
    expect(errorFingerprint('expected 1 to be 2', undefined)).not.toBe(errorFingerprint('connection refused', undefined));
  });

  it('simhash puts near-duplicates close and unrelated errors far apart', () => {
    const base = 'AssertionError: expected cart total to equal discounted price after applying coupon code at checkout step';
    const near = base + ' in test';
    const far = 'ECONNREFUSED: connect to database server failed while running migrations for the users table';
    const hb = simhash(normalizeErrorText(base, undefined));
    expect(hammingDistance(hb, simhash(normalizeErrorText(near, undefined)))).toBeLessThanOrEqual(12);
    expect(hammingDistance(hb, simhash(normalizeErrorText(far, undefined)))).toBeGreaterThan(12);
  });

  it('failureKind heuristics', () => {
    expect(failureKind('Exceeded timeout of 5000 ms', undefined)).toBe('timeout');
    expect(failureKind('connect ECONNREFUSED 127.0.0.1:5432', undefined)).toBe('network');
    expect(failureKind('JavaScript heap out of memory', undefined)).toBe('resource');
    expect(failureKind('panic: runtime error', undefined)).toBe('crash');
    expect(failureKind('expected 1 to be 2', undefined)).toBe('assertion');
    expect(failureKind('weird', undefined)).toBe('unknown');
  });
});
