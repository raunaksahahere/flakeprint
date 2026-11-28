import { gunzipSync, gzipSync } from 'node:zlib';
import type { AttemptRecord, AttemptShard, TestResult } from './types.ts';

/**
 * Path of an attempt shard on the data branch. One file per (run, attempt, job instance), so
 * concurrent jobs never write the same path. The commit SHA is a directory so all attempts for a
 * commit can be listed without reading any file.
 */
export function shardPath(a: Pick<AttemptRecord, 'recordedAt' | 'sha' | 'runId' | 'runAttempt' | 'jobKey'>): string {
  const d = new Date(a.recordedAt);
  const yyyy = String(d.getUTCFullYear());
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  if (!/^[0-9a-f]{7,64}$/i.test(a.sha)) throw new Error(`invalid commit sha: ${a.sha}`);
  if (!/^\d+$/.test(a.runId)) throw new Error(`invalid run id: ${a.runId}`);
  if (!/^j_[0-9a-f]+$/.test(a.jobKey)) throw new Error(`invalid job key: ${a.jobKey}`);
  return `runs/${yyyy}/${mm}/${a.sha.toLowerCase()}/${a.runId}-${a.runAttempt}-${a.jobKey}.ndjson.gz`;
}

const SHARD_RE = /^runs\/(\d{4})\/(\d{2})\/([0-9a-f]{7,64})\/(\d+)-(\d+)-(j_[0-9a-f]+)\.ndjson\.gz$/;

export function parseShardPath(p: string): { sha: string; runId: string; runAttempt: number; jobKey: string } | undefined {
  const m = SHARD_RE.exec(p);
  if (!m) return undefined;
  return { sha: m[3]!, runId: m[4]!, runAttempt: Number(m[5]), jobKey: m[6]! };
}

export function encodeShard(shard: AttemptShard): Buffer {
  const lines = [JSON.stringify({ type: 'attempt', ...shard.attempt })];
  for (const r of shard.results) lines.push(JSON.stringify({ type: 'result', ...r }));
  // mtime 0 keeps the bytes deterministic, so re-recording identical data is detectable.
  return gzipSync(Buffer.from(lines.join('\n') + '\n', 'utf8'), { level: 9 });
}

export function decodeShard(buf: Buffer | Uint8Array): AttemptShard {
  const text = gunzipSync(buf).toString('utf8');
  let attempt: AttemptRecord | undefined;
  const results: TestResult[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const obj = JSON.parse(line) as { type: string } & Record<string, unknown>;
    const { type, ...rest } = obj;
    if (type === 'attempt') attempt = rest as unknown as AttemptRecord;
    else if (type === 'result') results.push(rest as unknown as TestResult);
  }
  if (!attempt) throw new Error('shard has no attempt header');
  if (attempt.schema !== 'flakeprint.attempt/v1') throw new Error(`unsupported shard schema: ${attempt.schema}`);
  return { attempt, results };
}
