import 'server-only';
import { applyRenames, buildTestStats, detectRenames, repoOverview, testHealth } from '@flakeprint/core';
import type { AttemptShard, Rename, RepoOverview, TestStats } from '@flakeprint/core';
import type { GitHubClient } from '@/lib/github';
import { loadAllShards } from '@/features/runs/runview';

export type Health = ReturnType<typeof testHealth>;

export interface RepoHistory {
  exists: boolean;
  shards: AttemptShard[];
  stats: TestStats[];
  health: Map<string, Health>;
  overview: RepoOverview;
  renames: Rename[];
  unreadable: string[];
  truncated: boolean;
}

/** Everything recorded for a repo, with history following renamed tests. */
export async function loadRepoHistory(gh: GitHubClient, owner: string, repo: string, branch: string, limit = 2000): Promise<RepoHistory> {
  const loaded = await loadAllShards(gh, owner, repo, branch, limit);
  const raw = (loaded?.shards ?? []).filter((s) => s.attempt.repo.toLowerCase() === `${owner}/${repo}`.toLowerCase());
  const renames = detectRenames(raw);
  const shards = applyRenames(raw, renames);
  const stats = buildTestStats(shards);
  const now = Date.now();
  const health = new Map(stats.map((s) => [s.idHash, testHealth(s, 14, now)]));
  return { exists: !!loaded, shards, stats, health, overview: repoOverview(shards, stats), renames, unreadable: loaded?.unreadable ?? [], truncated: loaded?.truncated ?? false };
}
