import { sha256Hex } from './hash.ts';
import type { FailureKind } from './types.ts';

const FRAME_LINES = 8;

/**
 * Normalise error text so the same failure produces the same text across runs: strips timestamps,
 * UUIDs, hex addresses, temp paths, CI workspace prefixes and all numbers.
 */
export function normalizeErrorText(message: string | undefined, details: string | undefined): string {
  const stack = (details ?? '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    // If the stack repeats the message as its first line, don't count it twice.
    .filter((l, i) => !(i === 0 && message && l.includes(message.trim().split('\n')[0]!)))
    .slice(0, FRAME_LINES);
  const raw = [message ?? '', ...stack].join('\n');
  return raw
    .replace(/\\/g, '/')
    .replace(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?/g, '<ts>')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<uuid>')
    .replace(/\b0x[0-9a-f]+\b/gi, '<hex>')
    .replace(/\b[0-9a-f]{16,}\b/gi, '<hex>')
    .replace(/(?:\/tmp|\/var\/folders|\/private\/var\/folders|[a-z]:\/Users\/[^/\s]+\/AppData\/Local\/Temp|\/home\/runner\/work\/_temp|\/__w\/_temp|\$TMPDIR)\/[^\s:'")]*/gi, '<tmp>')
    .replace(/\/home\/runner\/work\/[^/\s]+\/[^/\s]+\//g, '')
    .replace(/\/Users\/runner\/work\/[^/\s]+\/[^/\s]+\//g, '')
    .replace(/[a-z]:\/a\/[^/\s]+\/[^/\s]+\//gi, '')
    .replace(/\d+(?:\.\d+)?/g, 'N')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

/** Stable short fingerprint of a failure. */
export function errorFingerprint(message: string | undefined, details: string | undefined): string {
  return 'fp_' + sha256Hex(normalizeErrorText(message, details)).slice(0, 12);
}

function tokenHash64(token: string): bigint {
  return BigInt('0x' + sha256Hex(token).slice(0, 16));
}

/** 64-bit SimHash over word 3-shingles of the normalised error text (hex string). */
export function simhash(normalized: string): string {
  const words = normalized.toLowerCase().split(/[^a-z0-9<>_]+/).filter(Boolean);
  const shingles: string[] = [];
  if (words.length < 3) shingles.push(...words);
  else for (let i = 0; i + 3 <= words.length; i++) shingles.push(words.slice(i, i + 3).join(' '));
  if (!shingles.length) return '0'.repeat(16);
  const v = new Array<number>(64).fill(0);
  for (const s of shingles) {
    const h = tokenHash64(s);
    for (let b = 0; b < 64; b++) v[b]! += (h >> BigInt(b)) & 1n ? 1 : -1;
  }
  let out = 0n;
  for (let b = 0; b < 64; b++) if (v[b]! > 0) out |= 1n << BigInt(b);
  return out.toString(16).padStart(16, '0');
}

export function hammingDistance(a: string, b: string): number {
  let x = BigInt('0x' + a) ^ BigInt('0x' + b);
  let n = 0;
  while (x) {
    n += Number(x & 1n);
    x >>= 1n;
  }
  return n;
}

/** Heuristic label from error text only. Used for grouping, never presented as a diagnosis. */
export function failureKind(message: string | undefined, details: string | undefined, type?: string): FailureKind {
  const t = `${type ?? ''}\n${message ?? ''}\n${(details ?? '').split('\n').slice(0, 5).join('\n')}`;
  if (/time(?:d)?[ -]?out|timeout|exceeded .*time|deadline exceeded/i.test(t)) return 'timeout';
  if (/ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up|connection (?:refused|reset)|network|getaddrinfo|503 Service Unavailable|502 Bad Gateway/i.test(t)) return 'network';
  if (/out of memory|ENOMEM|heap|EMFILE|ENOSPC|no space left|too many open files/i.test(t)) return 'resource';
  if (/segmentation fault|SIGSEGV|SIGABRT|SIGKILL|core dumped|panic:/i.test(t)) return 'crash';
  if (/assert|expect(?:ed)?|toBe|toEqual|AssertionError|ComparisonFailure|should/i.test(t)) return 'assertion';
  return 'unknown';
}

export function isTimeout(message: string | undefined, details: string | undefined, type?: string): boolean {
  return failureKind(message, details, type) === 'timeout';
}
