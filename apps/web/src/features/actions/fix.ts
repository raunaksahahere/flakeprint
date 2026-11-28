/** Pure helpers for "Propose fix" and the per-user preference cookie. Everything here treats its input as untrusted. */

export const FIX_LABEL = 'flakeprint-fix';
export const STRESS_WORKFLOW = 'stress.yml';
export const PREFS_COOKIE = 'fp_prefs';
export const DEFAULT_FIX_LIMIT = 10;
/** Files larger than this are not sent to the model; an issue is opened instead. */
export const MAX_FIX_LINES = 400;
export const MAX_FIX_CHARS = 40_000;

export const marker = (idHash: string) => `<!-- flakeprint-fix:${idHash} -->`;

/** "Max open fix PRs" from a form field: an integer 0–50, else undefined. */
export function parseFixLimit(raw: unknown): number | undefined {
  const s = String(raw ?? '').trim();
  return /^\d{1,2}$/.test(s) && Number(s) <= 50 ? Number(s) : undefined;
}

/** The fp_prefs cookie value; anything invalid means the default. */
export function readFixLimit(cookie: string | undefined): number {
  return parseFixLimit(cookie) ?? DEFAULT_FIX_LIMIT;
}

/** A git ref a user may dispatch on (the backend's rule plus no leading/trailing slash). */
export function validRef(ref: string): boolean {
  return /^[A-Za-z0-9._/-]{1,100}$/.test(ref) && !ref.includes('..') && !ref.startsWith('/') && !ref.endsWith('/') && !ref.startsWith('-');
}

/** A repository-relative file path: no absolute paths, no `..`, no backslashes. */
export function safeRepoPath(p: string | null | undefined): string | undefined {
  if (!p || p.length > 500 || p.startsWith('/') || /[\\\0]/.test(p)) return undefined;
  const parts = p.split('/');
  return parts.every((x) => x && x !== '.' && x !== '..') ? p : undefined;
}

/** Why a file is not suitable for an AI edit, or undefined if it is. */
export function unsuitable(content: string): string | undefined {
  if (content.includes('\0') || content.includes('�')) return 'it is not a UTF-8 text file';
  if (content.length > MAX_FIX_CHARS) return `it has ${content.length} characters (limit ${MAX_FIX_CHARS})`;
  const lines = content.split('\n').length;
  if (lines > MAX_FIX_LINES) return `it has ${lines} lines (limit ${MAX_FIX_LINES})`;
  return undefined;
}

export interface Edit {
  search: string;
  replace: string;
}

/** Applies search/replace edits; each `search` must occur exactly once and the result must differ. */
export function applyEdits(content: string, edits: unknown): { ok: true; content: string } | { ok: false; reason: string } {
  if (!Array.isArray(edits) || !edits.length) return { ok: false, reason: 'the model proposed no edits' };
  let out = content;
  for (const [i, e] of edits.entries()) {
    const { search, replace } = (e ?? {}) as Partial<Edit>;
    if (typeof search !== 'string' || typeof replace !== 'string' || !search) return { ok: false, reason: `edit ${i + 1} is malformed` };
    const at = out.indexOf(search);
    if (at < 0) return { ok: false, reason: `edit ${i + 1}: the text to replace was not found in the file` };
    if (out.indexOf(search, at + 1) >= 0) return { ok: false, reason: `edit ${i + 1}: the text to replace occurs more than once` };
    out = out.slice(0, at) + replace + out.slice(at + search.length);
  }
  return out === content ? { ok: false, reason: 'the edits do not change the file' } : { ok: true, content: out };
}

/** A Markdown code fence longer than any backtick run inside `text`. */
export function fenced(text: string): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const f = '`'.repeat(Math.max(3, longest + 1));
  return `${f}\n${text}\n${f}`;
}

export interface FixFacts {
  test: { name: string };
  flakeRate: { explanation: string };
  failures: number;
  executions: number;
  fingerprints: Array<{ fingerprint: string; count: number }>;
}

export interface AiFix {
  summary: string;
  edits: Edit[];
  rationale: string;
  confidence: 'low' | 'medium';
}

function evidence(f: FixFacts): string {
  const fp = f.fingerprints[0];
  return ['**Evidence**', `- Flake rate: ${f.flakeRate.explanation}`, `- Failures: ${f.failures} of ${f.executions} executions`, `- Top fingerprint: ${fp ? `\`${fp.fingerprint}\` (${fp.count}×)` : 'none'}`].join('\n');
}

/**
 * Model text going into a PR/issue body: no @-mentions (they would ping real people) and no HTML
 * comments (a fake `flakeprint-fix` marker would block another test's fix as "already proposed").
 */
export const untrusted = (s: string) => s.replace(/@(?=[A-Za-z0-9])/g, '@​').replace(/<!--/g, '&lt;!--');

const footer = (login: string) => `Proposed by Flakeprint on behalf of @${login}. Never merged automatically — review and test before merging.`;

export function prBody(o: { facts: FixFacts; fix: AiFix; idHash: string; login: string; model?: string }): string {
  return [`**Summary:** ${untrusted(o.fix.summary)}`, `**Rationale:** ${untrusted(o.fix.rationale)}`, `**Confidence:** ${o.fix.confidence}${o.model ? ` (model: ${o.model})` : ''}`, evidence(o.facts), marker(o.idHash), footer(o.login)].join('\n\n');
}

export function issueBody(o: { facts: FixFacts; idHash: string; login: string; path: string; why: string; fix?: AiFix }): string {
  return [
    `Flakeprint could not open a fix PR for \`${o.path}\`: ${o.why}.`,
    ...(o.fix ? [`**Summary:** ${untrusted(o.fix.summary)}`, `**Rationale:** ${untrusted(o.fix.rationale)}`, `**Attempted edits**\n\n${fenced(untrusted(JSON.stringify(o.fix.edits, null, 2)))}`] : []),
    evidence(o.facts),
    marker(o.idHash),
    `Opened by Flakeprint on behalf of @${o.login}.`,
  ].join('\n\n');
}
