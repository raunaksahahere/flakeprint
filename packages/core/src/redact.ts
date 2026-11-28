export const REDACTED = '[REDACTED]';

const PATTERNS: Array<[RegExp, string]> = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, REDACTED],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}\b/g, REDACTED],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, REDACTED],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, REDACTED],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}\b/g, REDACTED],
  [/\bsk-[A-Za-z0-9_-]{20,}\b/g, REDACTED],
  [/\bAIza[0-9A-Za-z_-]{35}\b/g, REDACTED],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, REDACTED],
  [/\b(Bearer|Basic|token)\s+[A-Za-z0-9\-._~+/]{12,}=*/gi, `$1 ${REDACTED}`],
  // scheme://user:password@host
  [/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/:@]+:[^\s/@]+@/gi, `$1${REDACTED}@`],
  // key=value / key: value / "key": "value" where the key names a secret
  [
    /\b([A-Za-z0-9_.-]*(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credential|auth)[A-Za-z0-9_.-]*)(["']?\s*[:=]\s*["']?)([^\s"',;&]{3,})/gi,
    `$1$2${REDACTED}`,
  ],
];

/** Remove secrets from free text. `extra` are literal values that must never be stored. */
export function redact(input: string, extra: readonly string[] = []): string {
  let s = input;
  for (const v of extra) if (v && v.length >= 4) s = s.split(v).join(REDACTED);
  for (const [re, rep] of PATTERNS) s = s.replace(re, rep);
  return s;
}

export function truncate(s: string, maxChars: number, maxLines = Infinity): string {
  let out = s;
  const lines = out.split('\n');
  if (lines.length > maxLines) out = lines.slice(0, maxLines).join('\n') + `\n… (${lines.length - maxLines} more lines)`;
  if (out.length > maxChars) out = out.slice(0, maxChars) + '… (truncated)';
  return out;
}

export const MAX_MESSAGE_CHARS = 1000;
export const MAX_DETAILS_CHARS = 4000;
export const MAX_DETAILS_LINES = 40;

/** Redact then truncate — the only way error text is allowed to reach storage. */
export function sanitizeMessage(s: string | undefined, extra: readonly string[] = []): string | undefined {
  if (!s) return undefined;
  return truncate(redact(s, extra), MAX_MESSAGE_CHARS, 10);
}

export function sanitizeDetails(s: string | undefined, extra: readonly string[] = []): string | undefined {
  if (!s) return undefined;
  return truncate(redact(s, extra), MAX_DETAILS_CHARS, MAX_DETAILS_LINES);
}
