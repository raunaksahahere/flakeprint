import { A4, PdfWriter, fitText } from './pdf.ts';
import type { Rgb } from './pdf.ts';
import type { RepoOverview, TestStats } from './stats.ts';

export interface ReportPdfInput {
  repo: string;
  overview: RepoOverview;
  stats: TestStats[];
  health: (s: TestStats) => string;
  detector: string;
  /** Link printed in the footer (e.g. the dashboard URL of the repository). */
  link?: string;
  /** Cap on rows in the "all tracked tests" table. */
  maxRows?: number;
  now?: Date;
}

const M = 40; // page margin
const GRAY: Rgb = [0.42, 0.45, 0.5];
const LIGHT: Rgb = [0.93, 0.94, 0.96];
const RULE: Rgb = [0.82, 0.84, 0.87];
const STATE_COLOR: Record<string, Rgb> = { flaky: [0.75, 0.38, 0], broken: [0.75, 0.1, 0.1], recovered: [0.1, 0.5, 0.25], healthy: [0.25, 0.3, 0.35] };
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const day = (iso?: string) => (iso ? iso.slice(0, 10) : '-');
const minutes = (m: number) => (m >= 10 ? String(Math.round(m)) : String(Math.round(m * 100) / 100));

interface Col {
  head: string;
  width: number;
  align?: 'right';
  cell: (s: TestStats, health: string) => string;
}

/**
 * Reliability report for one repository as a PDF: summary, the tests that need attention (flaky,
 * broken, recovered) ranked by severity, then every tracked test. Same numbers as the dashboard
 * and the CSV/JSON export.
 */
export function repoReportPdf(input: ReportPdfInput): Uint8Array {
  const now = input.now ?? new Date();
  const o = input.overview;
  const pdf = new PdfWriter({ title: `Flakeprint report: ${input.repo}`, author: 'Flakeprint', subject: 'Flaky test reliability report' });
  let y = 0;
  const bottom = A4.height - M - 24;
  const newPage = () => {
    pdf.addPage();
    y = M;
  };
  const need = (h: number) => {
    if (y + h > bottom) newPage();
  };
  newPage();

  // ---- header ----
  pdf.text(M, y + 18, 'Flakeprint reliability report', { size: 20, bold: true });
  y += 40;
  pdf.text(M, y, input.repo, { size: 13, bold: true });
  y += 16;
  pdf.text(M, y, `Generated ${now.toISOString().slice(0, 16).replace('T', ' ')} UTC · history ${day(o.firstRecordedAt)} to ${day(o.lastRecordedAt)} · ${input.detector}`, { size: 8.5, color: GRAY });
  y += 22;

  // ---- summary tiles ----
  const tiles: Array<[string, string]> = [
    ['Tracked tests', String(o.tracked)],
    ['Healthy', String(o.healthy)],
    ['Flaky', String(o.flaky)],
    ['Broken', String(o.broken)],
    ['New flaky (7 days)', String(o.newlyDetected)],
    ['Recovered', String(o.recovered)],
    ['Critical', String(o.critical)],
    ['CI minutes re-run', minutes(o.ciMinutesLost)],
    ['Attempts recorded', String(o.attempts)],
    ['Commits', String(o.commits)],
  ];
  const perRow = 5;
  const tw = (A4.width - 2 * M - (perRow - 1) * 8) / perRow;
  tiles.forEach(([label, value], i) => {
    const x = M + (i % perRow) * (tw + 8);
    const ty = y + Math.floor(i / perRow) * 50;
    pdf.rect(x, ty, tw, 42, LIGHT);
    pdf.text(x + 8, ty + 22, value, { size: 16, bold: true });
    pdf.text(x + 8, ty + 35, label, { size: 7.5, color: GRAY });
  });
  y += Math.ceil(tiles.length / perRow) * 50 + 8;
  for (const line of [
    'A test is flaky only when it failed and passed on the same commit with identical settings (workflow, job, matrix, OS).',
    'Flake rate: Beta-Binomial posterior mean with a 90% credible interval, for tests that flipped at least once and have enough runs.',
  ]) {
    pdf.text(M, y, line, { size: 8, color: GRAY });
    y += 11;
  }
  y += 10;

  // ---- tables ----
  const cols: Col[] = [
    { head: 'Test', width: 190, cell: (s) => s.name },
    { head: 'State', width: 52, cell: (_s, h) => h },
    { head: 'Flake rate (90% CI)', width: 92, cell: (s) => (!s.flipCommits ? '-' : s.flakeRate.shown ? `${pct(s.flakeRate.mean)} (${pct(s.flakeRate.lower)}-${pct(s.flakeRate.upper)})` : 'few runs') },
    { head: 'Fail 30d', width: 42, align: 'right', cell: (s) => (s.windows.d30.executions ? pct(s.windows.d30.rate) : '-') },
    { head: 'Blocked', width: 38, align: 'right', cell: (s) => String(s.impact.blockedAttempts) },
    { head: 'CI min', width: 38, align: 'right', cell: (s) => minutes(s.impact.ciMinutesLost) },
    { head: 'Last failure', width: 63, align: 'right', cell: (s) => day(s.lastFailure?.recordedAt) },
  ];
  const header = () => {
    pdf.rect(M, y, A4.width - 2 * M, 16, LIGHT);
    let x = M;
    for (const c of cols) {
      pdf.text(c.align === 'right' ? x + c.width - 4 : x + 4, y + 11, c.head, { size: 7.5, bold: true, align: c.align === 'right' ? 'right' : 'left' });
      x += c.width;
    }
    y += 16;
  };
  const table = (title: string, rows: TestStats[], note?: string) => {
    need(60);
    pdf.text(M, y + 12, title, { size: 12, bold: true });
    y += 20;
    if (note) {
      pdf.text(M, y + 2, note, { size: 8, color: GRAY });
      y += 12;
    }
    if (!rows.length) {
      pdf.text(M, y + 10, 'None.', { size: 9, color: GRAY });
      y += 24;
      return;
    }
    header();
    for (const s of rows) {
      if (y + 24 > bottom) {
        newPage();
        pdf.text(M, y + 10, `${title} (continued)`, { size: 9, bold: true, color: GRAY });
        y += 16;
        header();
      }
      const h = input.health(s);
      let x = M;
      for (const c of cols) {
        const v = c.cell(s, h);
        if (c.head === 'Test') {
          pdf.text(x + 4, y + 10, fitText(v, c.width - 8, 8.5), { size: 8.5 });
          pdf.text(x + 4, y + 19, fitText(s.file || s.testId, c.width - 8, 6.5), { size: 6.5, color: GRAY });
        } else {
          const t = fitText(v, c.width - 8, 8, c.head === 'State');
          pdf.text(c.align === 'right' ? x + c.width - 4 : x + 4, y + 10, t, { size: 8, bold: c.head === 'State', align: c.align === 'right' ? 'right' : 'left', ...(c.head === 'State' ? { color: STATE_COLOR[h] ?? GRAY } : {}) });
        }
        x += c.width;
      }
      y += 23;
      pdf.line(M, y, A4.width - M, y, { color: RULE, width: 0.4 });
    }
    y += 16;
  };

  const rank = { broken: 0, flaky: 1, recovered: 2, healthy: 3 } as Record<string, number>;
  const bySeverity = (a: TestStats, b: TestStats) => (rank[input.health(a)] ?? 9) - (rank[input.health(b)] ?? 9) || b.impact.severity - a.impact.severity || a.name.localeCompare(b.name, 'en', { numeric: true });
  const attention = input.stats.filter((s) => input.health(s) !== 'healthy').sort(bySeverity);
  table('Tests that need attention', attention, 'Broken, flaky and recently recovered tests, most severe first.');

  if (o.topTimeWasters.length) {
    need(40 + o.topTimeWasters.length * 14);
    pdf.text(M, y + 12, 'Where CI time goes', { size: 12, bold: true });
    y += 24;
    for (const t of o.topTimeWasters) {
      pdf.text(M, y, fitText(t.name, 360, 9), { size: 9 });
      pdf.text(A4.width - M, y, `${minutes(t.ciMinutesLost)} min re-run · ${t.blockedAttempts} blocked attempt(s)`, { size: 9, align: 'right', color: GRAY });
      y += 14;
    }
    y += 14;
  }

  const max = input.maxRows ?? 1000;
  const all = [...input.stats].sort(bySeverity);
  table('All tracked tests', all.slice(0, max), all.length > max ? `First ${max} of ${all.length} tests; the CSV export has all of them.` : `${all.length} test(s).`);

  // ---- footer on every page ----
  const n = pdf.pageCount;
  for (let i = 0; i < n; i++) {
    pdf.line(M, A4.height - M - 10, A4.width - M, A4.height - M - 10, { color: RULE, width: 0.4, page: i });
    pdf.text(M, A4.height - M + 2, fitText(`Flakeprint · ${input.repo}${input.link ? ` · ${input.link}` : ''}`, 400, 7.5), { size: 7.5, color: GRAY, page: i });
    pdf.text(A4.width - M, A4.height - M + 2, `Page ${i + 1} of ${n}`, { size: 7.5, color: GRAY, align: 'right', page: i });
  }
  return pdf.toBytes(now);
}
