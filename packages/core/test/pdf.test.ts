import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { PdfWriter, buildTestStats, fitText, pdfSafe, repoOverview, repoReportPdf, testHealth, textWidth } from '../src/index.ts';
import { shard } from './helpers.ts';

const sha = (i: number) => i.toString(16).padStart(40, '0');
const latin1 = (b: Uint8Array) => Buffer.from(b).toString('latin1');

/** Every xref entry must point at "<n> 0 obj", and startxref at the xref table. */
function checkStructure(bytes: Uint8Array) {
  const s = latin1(bytes);
  expect(s.startsWith('%PDF-1.4\n')).toBe(true);
  expect(s.endsWith('%%EOF\n')).toBe(true);
  const start = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(s)![1]);
  expect(s.slice(start, start + 4)).toBe('xref');
  const [, count] = /^xref\n0 (\d+)\n/.exec(s.slice(start))!;
  const entries = s.slice(start).split('\n').slice(3, 2 + Number(count));
  entries.forEach((e, i) => expect(s.slice(Number(e.slice(0, 10)), Number(e.slice(0, 10)) + 10)).toMatch(new RegExp(`^${i + 1} 0 obj`)));
  return s;
}

function pdftotext(bytes: Uint8Array): string | undefined {
  try {
    const dir = mkdtempSync(join(tmpdir(), 'fp-pdf-'));
    writeFileSync(join(dir, 'r.pdf'), bytes);
    return execFileSync('pdftotext', ['-layout', join(dir, 'r.pdf'), '-'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return undefined; // pdftotext not installed: the structural checks still run
  }
}

describe('pdf writer', () => {
  it('measures Helvetica text and fits it to a width', () => {
    expect(textWidth('Hello', 10)).toBeCloseTo((722 + 556 + 222 + 222 + 556) / 100, 6);
    expect(textWidth('Hello', 10, true)).toBeGreaterThan(textWidth('Hello', 10));
    const all = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('');
    expect(Number.isFinite(textWidth(all, 10)) && Number.isFinite(textWidth(all, 10, true))).toBe(true);
    const cut = fitText('a very long test name that does not fit', 60, 9);
    expect(cut.endsWith('...')).toBe(true);
    expect(textWidth(cut, 9)).toBeLessThanOrEqual(60);
    expect(fitText('short', 60, 9)).toBe('short');
  });

  it('keeps WinAnsi text and transliterates the rest', () => {
    expect(pdfSafe('café – “ok” → done…')).toBe('café - "ok" -> done...');
    expect(pdfSafe('naïve Ünïcode')).toBe('naïve Ünïcode');
    expect(pdfSafe('ąę 日本 🙂')).toBe('ae ?? ?');
    expect(pdfSafe('line\nbreak')).toBe('line break');
  });

  it('writes a valid file with escaped text and compressed pages', () => {
    const w = new PdfWriter({ title: 'T (1)' });
    w.text(40, 60, 'Paren (a) and back\\slash');
    w.addPage();
    w.rect(40, 40, 100, 20, [0.9, 0.9, 0.9]);
    w.line(40, 80, 200, 80);
    const s = checkStructure(w.toBytes(new Date(Date.UTC(2026, 10, 28))));
    expect(s).toContain('/Count 2');
    expect(s).toContain('/Title (T \\(1\\))');
    expect(s).toContain('/CreationDate (D:20261128000000Z)');
    const stream = /stream\n([\s\S]*?)\nendstream/.exec(s)![1]!;
    expect(inflateSync(Buffer.from(stream, 'latin1')).toString('latin1')).toContain('(Paren \\(a\\) and back\\\\slash) Tj');
  });
});

describe('repository report PDF', () => {
  // 30 commits: "checkout webhook" flips on every 4th commit, "ledger" fails from commit 25, 60 healthy tests.
  const names = Array.from({ length: 60 }, (_, i) => `healthy ${i} – ünïcode 日本`);
  const shards: ReturnType<typeof shard>[] = [];
  for (let c = 1; c <= 30; c++) {
    const flip = c % 4 === 0;
    const tests = Object.fromEntries([['checkout webhook', flip ? 'F' : 'P'], ['ledger', c >= 25 ? 'F' : 'P'], ...names.map((n) => [n, 'P'])]) as Record<string, 'P' | 'F'>;
    shards.push(shard({ sha: sha(c), runId: 100 + c, attempt: 1, tests }));
    if (flip || c >= 25) shards.push(shard({ sha: sha(c), runId: 100 + c, attempt: 2, tests: { ...tests, 'checkout webhook': 'P' } }));
  }
  const now = new Date(Date.UTC(2026, 10, 28));
  const stats = buildTestStats(shards, { now });
  const health = (s: (typeof stats)[number]) => testHealth(s, 14, now.getTime());
  const input = { repo: 'acme/shop', overview: repoOverview(shards, stats, { now }), stats, health, detector: 'flakeprint-detector/test', link: 'https://example.test/repos/acme/shop', now };

  it('summarises the repository and lists the tests that need attention first', () => {
    const bytes = repoReportPdf(input);
    const s = checkStructure(bytes);
    const pages = Number(/\/Type \/Pages \/Kids \[[^\]]*\] \/Count (\d+)/.exec(s)![1]);
    expect(pages).toBeGreaterThanOrEqual(2); // 62 tests do not fit on one page
    const text = pdftotext(bytes);
    if (text === undefined) return;
    expect(text).toContain('Flakeprint reliability report');
    expect(text).toContain('acme/shop');
    expect(text).toMatch(/Tracked tests/);
    expect(text).toContain('Tests that need attention');
    expect(text).toContain('checkout webhook');
    expect(text).toContain('All tracked tests');
    expect(text).toContain(`Page ${pages} of ${pages}`);
    expect(text).toContain('ünïcode ??'); // Latin-1 kept, CJK replaced, nothing crashes
    // attention table: broken "ledger" before flaky "checkout webhook"
    const attention = text.slice(text.indexOf('Tests that need attention'), text.indexOf('All tracked tests'));
    expect(attention.indexOf('ledger')).toBeGreaterThan(-1);
    expect(attention.indexOf('ledger')).toBeLessThan(attention.indexOf('checkout webhook'));
    expect(attention).toMatch(/flaky/);
    expect(attention).toMatch(/broken/);
  });

  it('caps the full table and says where to find the rest', () => {
    const text = pdftotext(repoReportPdf({ ...input, maxRows: 5 }));
    if (text !== undefined) expect(text).toContain('First 5 of 62 tests; the CSV export has all of them.');
  });

  it('handles a repository with no history', () => {
    const empty = repoReportPdf({ ...input, overview: repoOverview([], [], { now }), stats: [] });
    checkStructure(empty);
    const text = pdftotext(empty);
    if (text !== undefined) expect(text).toContain('None.');
  });
});
