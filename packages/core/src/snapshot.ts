import { gunzipSync, gzipSync } from 'node:zlib';
import { dedupeShards } from './classify.ts';
import { parseShardPath } from './shard.ts';
import type { AttemptRecord, AttemptShard, TestResult } from './types.ts';

/**
 * A monthly snapshot rolls many shards into one file: `snapshots/YYYY/MM.ndjson.gz`. Each attempt
 * line is followed by its result lines, exactly like a shard, so the same decoder logic applies.
 * NDJSON+gzip keeps the Action dependency-free and the format diff- and grep-friendly.
 */
const SNAP_RE = /^snapshots\/(\d{4})\/(\d{2})\.ndjson\.gz$/;

export function snapshotPath(year: number | string, month: number | string): string {
  return `snapshots/${String(year)}/${String(month).padStart(2, '0')}.ndjson.gz`;
}

export function parseSnapshotPath(p: string): { year: number; month: number } | undefined {
  const m = SNAP_RE.exec(p);
  return m ? { year: Number(m[1]), month: Number(m[2]) } : undefined;
}

export function encodeSnapshot(shards: AttemptShard[]): Buffer {
  // Built as buffers, not one string: a big month can exceed V8's maximum string length.
  const parts: Buffer[] = [];
  for (const s of dedupeShards(shards)) {
    const lines = [JSON.stringify({ type: 'attempt', ...s.attempt })];
    for (const r of s.results) lines.push(JSON.stringify({ type: 'result', ...r }));
    parts.push(Buffer.from(lines.join('\n') + '\n', 'utf8'));
  }
  return gzipSync(Buffer.concat(parts), { level: 9 });
}

export function decodeSnapshot(buf: Buffer | Uint8Array): AttemptShard[] {
  const out: AttemptShard[] = [];
  let cur: AttemptShard | undefined;
  const raw = gunzipSync(buf);
  for (let start = 0; start < raw.length; ) {
    let end = raw.indexOf(10, start);
    if (end === -1) end = raw.length;
    const line = raw.toString('utf8', start, end);
    start = end + 1;
    if (!line.trim()) continue;
    const { type, ...rest } = JSON.parse(line) as { type: string } & Record<string, unknown>;
    if (type === 'attempt') {
      const a = rest as unknown as AttemptRecord;
      if (a.schema !== 'flakeprint.attempt/v1') throw new Error(`unsupported attempt schema: ${a.schema}`);
      cur = { attempt: a, results: [] };
      out.push(cur);
    } else if (type === 'result') {
      if (!cur) throw new Error('snapshot result before any attempt');
      cur.results.push(rest as unknown as TestResult);
    }
  }
  return out;
}

export interface CompactionPlan {
  /** Snapshot path → shard paths to roll into it. */
  compact: Map<string, string[]>;
  /** Shard or snapshot paths older than the retention window. */
  expire: string[];
}

function monthOf(path: string): { year: number; month: number } | undefined {
  const m = /^runs\/(\d{4})\/(\d{2})\//.exec(path);
  return m ? { year: Number(m[1]), month: Number(m[2]) } : parseSnapshotPath(path);
}

/**
 * Plan compaction: shards of months that ended more than `graceDays` ago are rolled into that
 * month's snapshot. With `retentionDays`, whole months that ended before the window are expired.
 */
export function planCompaction(paths: string[], now: Date, opts: { graceDays?: number; retentionDays?: number } = {}): CompactionPlan {
  const grace = (opts.graceDays ?? 3) * 86_400_000;
  const plan: CompactionPlan = { compact: new Map(), expire: [] };
  for (const p of paths) {
    const m = monthOf(p);
    if (!m) continue;
    const monthEnd = Date.UTC(m.year, m.month, 1); // first day of the next month
    if (opts.retentionDays !== undefined && monthEnd < now.getTime() - opts.retentionDays * 86_400_000) {
      plan.expire.push(p);
      continue;
    }
    if (parseShardPath(p) && monthEnd + grace <= now.getTime()) {
      const snap = snapshotPath(m.year, m.month);
      plan.compact.set(snap, [...(plan.compact.get(snap) ?? []), p]);
    }
  }
  return plan;
}

export interface DeletionFilter {
  /** Remove results whose test ID matches (exact, or `*` wildcards). */
  tests?: string[];
  /** Remove whole attempts of these workflow runs. */
  runs?: string[];
  /** Remove attempts on these commits. */
  shas?: string[];
}

function wildcard(p: string): RegExp {
  return new RegExp('^' + p.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$');
}

/** Apply a deletion filter. Returns the kept shards and how much was removed. */
export function applyDeletion(shards: AttemptShard[], f: DeletionFilter): { shards: AttemptShard[]; removedAttempts: number; removedResults: number } {
  const tests = (f.tests ?? []).map(wildcard);
  const runs = new Set(f.runs ?? []);
  const shas = new Set((f.shas ?? []).map((s) => s.toLowerCase()));
  let removedAttempts = 0;
  let removedResults = 0;
  const kept: AttemptShard[] = [];
  for (const s of shards) {
    if (runs.has(s.attempt.runId) || shas.has(s.attempt.sha.toLowerCase())) {
      removedAttempts++;
      removedResults += s.results.length;
      continue;
    }
    const results = tests.length ? s.results.filter((r) => !tests.some((t) => t.test(r.testId))) : s.results;
    removedResults += s.results.length - results.length;
    kept.push(results.length === s.results.length ? s : { attempt: s.attempt, results });
  }
  return { shards: kept, removedAttempts, removedResults };
}
