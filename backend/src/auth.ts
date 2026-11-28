import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export type Role = 'viewer' | 'analyst' | 'maintainer' | 'admin';
const RANK: Record<Role, number> = { viewer: 0, analyst: 1, maintainer: 2, admin: 3 };

export interface Principal {
  name: string;
  role: Role;
  /** Repos (owner/repo or owner/*) this key may touch; empty = all. */
  scopes: string[];
}

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/**
 * API keys from FLAKEPRINT_API_KEYS: entries `name:role:sha256(key)[:scope1|scope2]`, comma separated.
 * Only hashes are configured, so the plain key never sits in config. Example scope: `acme/*`.
 */
export function parseKeys(spec: string | undefined): Map<string, Principal> {
  const out = new Map<string, Principal>();
  for (const raw of (spec ?? '').split(',').map((x) => x.trim()).filter(Boolean)) {
    const [name, role, hash, scopes] = raw.split(':');
    if (!name || !role || !hash || !(role in RANK) || !/^[0-9a-f]{64}$/.test(hash)) throw new Error(`invalid FLAKEPRINT_API_KEYS entry for "${name ?? '?'}" (name:role:sha256hex[:scopes])`);
    out.set(hash, { name, role: role as Role, scopes: scopes ? scopes.split('|').filter(Boolean) : [] });
  }
  return out;
}

export function authenticate(keys: Map<string, Principal>, header: string | undefined): Principal | undefined {
  const m = /^Bearer\s+(\S+)$/i.exec(header ?? '');
  if (!m) return undefined;
  const h = sha256(m[1]!);
  // Constant-time compare against every stored hash.
  let found: Principal | undefined;
  for (const [stored, p] of keys) if (timingSafeEqual(Buffer.from(stored), Buffer.from(h))) found = p;
  return found;
}

export function allows(p: Principal, need: Role, repo?: string): boolean {
  if (RANK[p.role] < RANK[need]) return false;
  if (!repo || !p.scopes.length) return true;
  const r = repo.toLowerCase();
  return p.scopes.some((s) => s.toLowerCase() === r || (s.endsWith('/*') && r.startsWith(s.slice(0, -1).toLowerCase())));
}

/** GitHub webhook signature (X-Hub-Signature-256), constant time. */
export function verifyGithubSignature(secret: string, body: Buffer, header: string | undefined): boolean {
  if (!header?.startsWith('sha256=')) return false;
  const expected = Buffer.from('sha256=' + createHmac('sha256', secret).update(body).digest('hex'));
  const got = Buffer.from(header);
  return expected.length === got.length && timingSafeEqual(expected, got);
}
