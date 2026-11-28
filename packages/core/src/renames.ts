import { compareAttempts, dedupeShards } from './classify.ts';
import type { AttemptShard } from './types.ts';

export interface Rename {
  from: string;
  to: string;
  reason: 'moved-file' | 'renamed-test' | 'configured';
  /** Commit where the new ID first appeared. */
  sha?: string;
  similarity?: number;
}

/** Levenshtein similarity in [0, 1]. */
export function similarity(a: string, b: string): number {
  if (a === b) return 1;
  const m = a.length;
  const n = b.length;
  if (!m || !n) return 0;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return 1 - prev[n]! / Math.max(m, n);
}

function parts(id: string) {
  const [file = '', classname = '', ...rest] = id.split('::');
  return { file, classname, name: rest.join('::') };
}

/**
 * Heuristic rename detection. Walks commits in order; when a test ID disappears and new IDs appear
 * on the next commit with the same settings, pair them when:
 *  - the test name is identical and only the file path changed (moved file), or
 *  - file and class are identical and the names are ≥ `minSimilarity` similar (renamed test).
 * Each old ID maps to at most one new ID, and ambiguous candidates are skipped.
 */
export function detectRenames(shards: AttemptShard[], minSimilarity = 0.8): Rename[] {
  const bySettings = new Map<string, AttemptShard[]>();
  for (const s of dedupeShards(shards)) bySettings.set(s.attempt.settingsKey, [...(bySettings.get(s.attempt.settingsKey) ?? []), s]);
  const found = new Map<string, Rename>();
  for (const list of bySettings.values()) {
    list.sort((a, b) => compareAttempts(a.attempt, b.attempt));
    // Union of IDs per commit, in commit order.
    const commits: Array<{ sha: string; ids: Set<string> }> = [];
    for (const s of list) {
      const last = commits[commits.length - 1];
      if (last && last.sha === s.attempt.sha) for (const r of s.results) last.ids.add(r.testId);
      else commits.push({ sha: s.attempt.sha, ids: new Set(s.results.map((r) => r.testId)) });
    }
    const everSeen = new Set<string>();
    for (let i = 1; i < commits.length; i++) {
      const before = commits[i - 1]!.ids;
      const after = commits[i]!.ids;
      for (const id of before) everSeen.add(id);
      const gone = [...before].filter((id) => !after.has(id));
      const added = [...after].filter((id) => !before.has(id) && !everSeen.has(id));
      if (!gone.length || !added.length) continue;
      const used = new Set<string>();
      for (const g of gone) {
        const pg = parts(g);
        const cands = added
          .filter((a) => !used.has(a))
          .map((a) => {
            const pa = parts(a);
            if (pa.name === pg.name && pa.file !== pg.file) return { a, reason: 'moved-file' as const, sim: 1 };
            if (pa.file === pg.file && pa.classname === pg.classname) {
              const sim = similarity(pg.name, pa.name);
              if (sim >= minSimilarity) return { a, reason: 'renamed-test' as const, sim };
            }
            return undefined;
          })
          .filter((x): x is NonNullable<typeof x> => !!x)
          .sort((x, y) => y.sim - x.sim);
        if (!cands.length || (cands.length > 1 && cands[0]!.sim === cands[1]!.sim)) continue;
        const c = cands[0]!;
        used.add(c.a);
        if (!found.has(g)) found.set(g, { from: g, to: c.a, reason: c.reason, sha: commits[i]!.sha, similarity: Math.round(c.sim * 100) / 100 });
      }
    }
  }
  return [...found.values()];
}

/** Resolve chains (a→b, b→c ⇒ a→c) and rewrite old IDs so history follows the test. */
export function applyRenames(shards: AttemptShard[], renames: Array<Pick<Rename, 'from' | 'to'>>): AttemptShard[] {
  if (!renames.length) return shards;
  const map = new Map(renames.map((r) => [r.from, r.to]));
  const resolve = (id: string) => {
    let cur = id;
    for (let i = 0; i < 20 && map.has(cur); i++) cur = map.get(cur)!;
    return cur;
  };
  const idHashOf = new Map<string, string>();
  for (const s of shards) for (const r of s.results) idHashOf.set(r.testId, r.idHash);
  return shards.map((s) => {
    let changed = false;
    const results = s.results.map((r) => {
      const to = resolve(r.testId);
      if (to === r.testId) return r;
      changed = true;
      const p = parts(to);
      return { ...r, testId: to, idHash: idHashOf.get(to) ?? r.idHash, file: p.file, classname: p.classname, name: p.name };
    });
    return changed ? { attempt: s.attempt, results } : s;
  });
}
