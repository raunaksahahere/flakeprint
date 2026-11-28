import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { decodeShard, encodeShard, shardPath } from '@flakeprint/core';
import type { AttemptShard } from '@flakeprint/core';

/**
 * SQLite (built into Node) holds the backend's working state: mirrored history shards, webhook
 * deliveries (for idempotency), the job queue, analyses and the audit log. GitHub stays the source
 * of truth for history: everything here can be rebuilt by a sync.
 */
export class Store {
  readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS shards (repo TEXT NOT NULL, path TEXT NOT NULL, sha TEXT NOT NULL, run_id TEXT NOT NULL, recorded_at TEXT NOT NULL, body BLOB NOT NULL, PRIMARY KEY (repo, path));
      CREATE INDEX IF NOT EXISTS shards_repo ON shards (repo, recorded_at);
      CREATE TABLE IF NOT EXISTS deliveries (id TEXT PRIMARY KEY, event TEXT NOT NULL, repo TEXT, received_at TEXT NOT NULL, result TEXT);
      CREATE TABLE IF NOT EXISTS jobs (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, repo TEXT, payload TEXT NOT NULL, status TEXT NOT NULL, result TEXT, error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS jobs_status ON jobs (status, id);
      CREATE TABLE IF NOT EXISTS analyses (id INTEGER PRIMARY KEY AUTOINCREMENT, repo TEXT NOT NULL, sha TEXT NOT NULL, created_at TEXT NOT NULL, counts TEXT NOT NULL, report TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, actor TEXT NOT NULL, role TEXT NOT NULL, action TEXT NOT NULL, target TEXT, detail TEXT, ip TEXT);
      CREATE TABLE IF NOT EXISTS explanations (repo TEXT NOT NULL, id_hash TEXT NOT NULL, evidence_key TEXT NOT NULL, created_at TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (repo, id_hash, evidence_key));
    `);
  }

  /** Idempotent: the same shard path is stored once. Returns true when it was new. */
  putShard(repo: string, shard: AttemptShard): boolean {
    const path = shardPath(shard.attempt);
    const r = this.db.prepare('INSERT OR IGNORE INTO shards (repo, path, sha, run_id, recorded_at, body) VALUES (?, ?, ?, ?, ?, ?)').run(repo.toLowerCase(), path, shard.attempt.sha, shard.attempt.runId, shard.attempt.recordedAt, encodeShard(shard));
    return Number(r.changes) > 0;
  }

  hasShard(repo: string, path: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM shards WHERE repo = ? AND path = ?').get(repo.toLowerCase(), path);
  }

  shards(repo: string, limit = 5000): AttemptShard[] {
    const rows = this.db.prepare('SELECT body FROM shards WHERE repo = ? ORDER BY recorded_at DESC LIMIT ?').all(repo.toLowerCase(), limit) as Array<{ body: Uint8Array }>;
    return rows.map((r) => decodeShard(r.body));
  }

  repos(owner?: string): Array<{ repo: string; shards: number; last: string }> {
    const rows = this.db.prepare('SELECT repo, COUNT(*) AS n, MAX(recorded_at) AS last FROM shards GROUP BY repo ORDER BY repo').all() as Array<{ repo: string; n: number; last: string }>;
    return rows.filter((r) => !owner || r.repo.startsWith(owner.toLowerCase() + '/')).map((r) => ({ repo: r.repo, shards: Number(r.n), last: r.last }));
  }

  /** Records a webhook delivery; false when this delivery ID was already seen (duplicate). */
  firstDelivery(id: string, event: string, repo: string | undefined): boolean {
    const r = this.db.prepare('INSERT OR IGNORE INTO deliveries (id, event, repo, received_at) VALUES (?, ?, ?, ?)').run(id, event, repo ?? null, new Date().toISOString());
    return Number(r.changes) > 0;
  }

  enqueue(kind: string, repo: string | undefined, payload: unknown): number {
    const now = new Date().toISOString();
    const r = this.db.prepare('INSERT INTO jobs (kind, repo, payload, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(kind, repo ?? null, JSON.stringify(payload), 'queued', now, now);
    return Number(r.lastInsertRowid);
  }

  nextJob(): Job | undefined {
    const row = this.db.prepare("SELECT * FROM jobs WHERE status = 'queued' ORDER BY id LIMIT 1").get() as JobRow | undefined;
    if (!row) return undefined;
    this.db.prepare("UPDATE jobs SET status = 'running', attempts = attempts + 1, updated_at = ? WHERE id = ?").run(new Date().toISOString(), row.id);
    return toJob({ ...row, status: 'running' });
  }

  finishJob(id: number, status: 'done' | 'failed' | 'queued', result?: unknown, error?: string) {
    this.db.prepare('UPDATE jobs SET status = ?, result = ?, error = ?, updated_at = ? WHERE id = ?').run(status, result === undefined ? null : JSON.stringify(result), error ?? null, new Date().toISOString(), id);
  }

  job(id: number): Job | undefined {
    const row = this.db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as JobRow | undefined;
    return row ? toJob(row) : undefined;
  }

  recentJobs(limit = 20): Job[] {
    return (this.db.prepare('SELECT * FROM jobs ORDER BY id DESC LIMIT ?').all(limit) as unknown as JobRow[]).map(toJob);
  }

  saveAnalysis(repo: string, sha: string, counts: unknown, report: unknown): number {
    const r = this.db.prepare('INSERT INTO analyses (repo, sha, created_at, counts, report) VALUES (?, ?, ?, ?, ?)').run(repo.toLowerCase(), sha, new Date().toISOString(), JSON.stringify(counts), JSON.stringify(report));
    return Number(r.lastInsertRowid);
  }

  recentAnalyses(limit = 10): Array<{ id: number; repo: string; sha: string; created_at: string; counts: Record<string, number> }> {
    return (this.db.prepare('SELECT id, repo, sha, created_at, counts FROM analyses ORDER BY id DESC LIMIT ?').all(limit) as Array<{ id: number; repo: string; sha: string; created_at: string; counts: string }>).map((r) => ({ ...r, id: Number(r.id), counts: JSON.parse(r.counts) }));
  }

  audit(e: { actor: string; role: string; action: string; target?: string; detail?: unknown; ip?: string }) {
    this.db.prepare('INSERT INTO audit (at, actor, role, action, target, detail, ip) VALUES (?, ?, ?, ?, ?, ?, ?)').run(new Date().toISOString(), e.actor, e.role, e.action, e.target ?? null, e.detail === undefined ? null : JSON.stringify(e.detail), e.ip ?? null);
  }

  auditLog(limit = 100) {
    return this.db.prepare('SELECT * FROM audit ORDER BY id DESC LIMIT ?').all(Math.min(Math.max(1, limit || 100), 1000)) as Array<{ id: number; at: string; actor: string; role: string; action: string; target: string | null; detail: string | null; ip: string | null }>;
  }

  /** Detail of the latest audit entry for an action on a target (e.g. a ticket already created). */
  lastAuditDetail(action: string, target: string): unknown {
    const r = this.db.prepare('SELECT detail FROM audit WHERE action = ? AND target = ? ORDER BY id DESC LIMIT 1').get(action, target) as { detail: string | null } | undefined;
    return r?.detail ? JSON.parse(r.detail) : undefined;
  }

  cachedExplanation(repo: string, idHash: string, key: string): unknown {
    const r = this.db.prepare('SELECT body FROM explanations WHERE repo = ? AND id_hash = ? AND evidence_key = ?').get(repo.toLowerCase(), idHash, key) as { body: string } | undefined;
    return r ? JSON.parse(r.body) : undefined;
  }

  saveExplanation(repo: string, idHash: string, key: string, body: unknown) {
    this.db.prepare('INSERT OR REPLACE INTO explanations (repo, id_hash, evidence_key, created_at, body) VALUES (?, ?, ?, ?, ?)').run(repo.toLowerCase(), idHash, key, new Date().toISOString(), JSON.stringify(body));
  }

  /** Retention: drop mirrored shards and logs older than N days. */
  prune(days: number): { shards: number; deliveries: number; jobs: number } {
    const cut = new Date(Date.now() - days * 86_400_000).toISOString();
    return {
      shards: Number(this.db.prepare('DELETE FROM shards WHERE recorded_at < ?').run(cut).changes),
      deliveries: Number(this.db.prepare('DELETE FROM deliveries WHERE received_at < ?').run(cut).changes),
      jobs: Number(this.db.prepare("DELETE FROM jobs WHERE updated_at < ? AND status IN ('done','failed')").run(cut).changes),
    };
  }

  stats() {
    const one = (sql: string) => Number((this.db.prepare(sql).get() as { n: number }).n);
    return { shards: one('SELECT COUNT(*) AS n FROM shards'), repos: one('SELECT COUNT(DISTINCT repo) AS n FROM shards'), deliveries: one('SELECT COUNT(*) AS n FROM deliveries'), queued: one("SELECT COUNT(*) AS n FROM jobs WHERE status = 'queued'"), analyses: one('SELECT COUNT(*) AS n FROM analyses') };
  }
}

interface JobRow {
  id: number;
  kind: string;
  repo: string | null;
  payload: string;
  status: string;
  result: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
  attempts: number;
}

export interface Job {
  id: number;
  kind: string;
  repo?: string;
  payload: Record<string, unknown>;
  status: string;
  result?: unknown;
  error?: string;
  createdAt: string;
  updatedAt: string;
  attempts: number;
}

function toJob(r: JobRow): Job {
  return {
    id: Number(r.id), kind: r.kind, ...(r.repo ? { repo: r.repo } : {}), payload: JSON.parse(r.payload), status: r.status,
    ...(r.result ? { result: JSON.parse(r.result) } : {}), ...(r.error ? { error: r.error } : {}), createdAt: r.created_at, updatedAt: r.updated_at, attempts: Number(r.attempts),
  };
}
