import { deflateSync } from 'node:zlib';

/**
 * Minimal PDF 1.4 writer: A4 pages, the standard Helvetica fonts (no embedding), text, lines and
 * filled rectangles. Enough for tabular reports without a dependency. Text is encoded as
 * WinAnsi; characters outside it are transliterated or replaced with "?".
 */

// Helvetica advance widths (1/1000 em) for ASCII 32..126, from the standard AFM metrics.
// prettier-ignore
const HELV = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
// prettier-ignore
const HELV_BOLD = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];

export const A4 = { width: 595.28, height: 841.89 };
export type Rgb = [number, number, number];

const MAP: Record<string, string> = { '–': '-', '—': '-', '−': '-', '‘': "'", '’': "'", '“': '"', '”': '"', '…': '...', '→': '->', '←': '<-', '×': 'x', '≥': '>=', '≤': '<=', '•': '*', ' ': ' ' };

/** Reduce text to what WinAnsi Helvetica can show (Latin-1 printable), transliterating common symbols. */
export function pdfSafe(s: string): string {
  let out = '';
  for (const ch of String(s ?? '').replace(/[\r\n\t]+/g, ' ')) {
    if (MAP[ch]) out += MAP[ch];
    else {
      const c = ch.codePointAt(0)!;
      if ((c >= 0x20 && c <= 0x7e) || (c >= 0xa1 && c <= 0xff)) out += ch;
      else {
        // é → e etc. when a base letter exists; otherwise a placeholder.
        const base = ch.normalize('NFKD').replace(/[̀-ͯ]/g, '');
        out += base && [...base].every((b) => b.codePointAt(0)! >= 0x20 && b.codePointAt(0)! <= 0x7e) ? base : '?';
      }
    }
  }
  return out;
}

export function textWidth(s: string, size: number, bold = false): number {
  const t = bold ? HELV_BOLD : HELV;
  let w = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    w += c >= 32 && c <= 126 ? t[c - 32]! : 556;
  }
  return (w * size) / 1000;
}

/** Cut text to fit a width, ending with "..." when shortened. */
export function fitText(s: string, width: number, size: number, bold = false): string {
  const t = pdfSafe(s);
  if (textWidth(t, size, bold) <= width) return t;
  let lo = 0;
  let hi = t.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (textWidth(t.slice(0, mid) + '...', size, bold) <= width) lo = mid;
    else hi = mid - 1;
  }
  return t.slice(0, lo) + '...';
}

const esc = (s: string) => s.replace(/[\\()]/g, (c) => '\\' + c);
const num = (n: number) => (Math.round(n * 100) / 100).toString();
const rgb = (c: Rgb) => c.map((x) => num(x)).join(' ');

export class PdfWriter {
  private pages: string[][] = [];
  constructor(readonly info: { title: string; author?: string; subject?: string } = { title: 'Report' }) {}

  get pageCount() {
    return this.pages.length;
  }

  addPage(): number {
    this.pages.push([]);
    return this.pages.length - 1;
  }

  private ops(page?: number): string[] {
    if (!this.pages.length) this.addPage();
    return this.pages[page ?? this.pages.length - 1]!;
  }

  /** Text at (x, y) from the top-left of the page (y grows downwards, baseline at y). */
  text(x: number, y: number, s: string, o: { size?: number; bold?: boolean; color?: Rgb; align?: 'left' | 'right'; page?: number } = {}) {
    const size = o.size ?? 10;
    const t = pdfSafe(s);
    const left = o.align === 'right' ? x - textWidth(t, size, o.bold) : x;
    this.ops(o.page).push(`BT ${rgb(o.color ?? [0, 0, 0])} rg /${o.bold ? 'F2' : 'F1'} ${num(size)} Tf ${num(left)} ${num(A4.height - y)} Td (${esc(t)}) Tj ET`);
  }

  line(x1: number, y1: number, x2: number, y2: number, o: { width?: number; color?: Rgb; page?: number } = {}) {
    this.ops(o.page).push(`${rgb(o.color ?? [0, 0, 0])} RG ${num(o.width ?? 0.5)} w ${num(x1)} ${num(A4.height - y1)} m ${num(x2)} ${num(A4.height - y2)} l S`);
  }

  /** Filled rectangle; (x, y) is the top-left corner. */
  rect(x: number, y: number, w: number, h: number, fill: Rgb, o: { page?: number } = {}) {
    this.ops(o.page).push(`${rgb(fill)} rg ${num(x)} ${num(A4.height - y - h)} ${num(w)} ${num(h)} re f`);
  }

  toBytes(now = new Date()): Uint8Array {
    if (!this.pages.length) this.addPage();
    const objects: Buffer[] = [];
    const add = (body: string | Buffer) => {
      objects.push(typeof body === 'string' ? Buffer.from(body, 'latin1') : body);
      return objects.length;
    };
    const d = now.toISOString().replace(/[-:T]/g, '').slice(0, 14);
    add('<< /Type /Catalog /Pages 2 0 R >>');
    add('PAGES'); // placeholder, filled below
    add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    add(`<< /Title (${esc(pdfSafe(this.info.title))})${this.info.author ? ` /Author (${esc(pdfSafe(this.info.author))})` : ''}${this.info.subject ? ` /Subject (${esc(pdfSafe(this.info.subject))})` : ''} /Producer (Flakeprint) /CreationDate (D:${d}Z) >>`);
    const kids: number[] = [];
    for (const ops of this.pages) {
      const content = deflateSync(Buffer.from(ops.join('\n'), 'latin1'));
      const c = add(Buffer.concat([Buffer.from(`<< /Length ${content.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'), content, Buffer.from('\nendstream', 'latin1')]));
      kids.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4.width} ${A4.height}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${c} 0 R >>`));
    }
    objects[1] = Buffer.from(`<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`, 'latin1');

    const parts: Buffer[] = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
    let offset = parts[0]!.length;
    const offsets: number[] = [];
    objects.forEach((body, i) => {
      offsets.push(offset);
      const chunk = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`, 'latin1'), body, Buffer.from('\nendobj\n', 'latin1')]);
      parts.push(chunk);
      offset += chunk.length;
    });
    const xref = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`, ...offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`)].join('');
    parts.push(Buffer.from(`${xref}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${offset}\n%%EOF\n`, 'latin1'));
    return new Uint8Array(Buffer.concat(parts));
  }
}
