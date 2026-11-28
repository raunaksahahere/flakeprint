# Data-branch storage and overhead

Measured by `node scripts/storage.ts` on 2026-11-28 (Node 24.22.3). Synthetic suites from the simulation module: 10% flaky tests, 2 re-runs allowed, so some runs have 2–3 attempts.

| Tests per run | Runs | Attempts (shards) | Total shard size | Per attempt | Per 1,000 runs | One snapshot of all runs | Snapshot / shards |
|---|---|---|---|---|---|---|---|
| 50 | 1000 | 1476 | 2.19 MB | 1.5 KB | 2.19 MB | 0.39 MB | 18% |
| 300 | 1000 | 2876 | 18.10 MB | 6.4 KB | 18.10 MB | 17.08 MB | 94% |
| 1000 | 1000 | 2999 | 57.94 MB | 19.8 KB | 57.94 MB | 56.99 MB | 98% |

## CPU overhead

| Tests per run | Action analysis per run (encode + analyze with 200 history shards) | Dashboard stats over all 1,000 runs |
|---|---|---|
| 50 | 6 ms | 207 ms |
| 300 | 29 ms | 2375 ms |
| 1000 | 176 ms | 10858 ms |

Dashboard stats are computed once per page load over everything it reads (default cap: the newest 2,000 shards plus snapshots).

Network and git time are not included: the Action does one shallow fetch (`--depth=1`) and one push per attempt. With `partial-clone: true` it fetches trees only and pulls just the shards it reads.

## Guidance

- Shards are append-only and uniquely named, so the branch grows linearly. Run the `flakeprint-compact` workflow monthly: it rolls finished months into one snapshot per month. The main win is far fewer files (the GitHub trees API truncates large trees); bytes shrink a lot only for small suites, because gzip already compresses each shard well.
- Use `retention-days` to drop old months, and `delete-tests` / `delete-runs` + `squash-history` to remove data completely.
- Git keeps history of the data branch; `squash-history` replaces it with a single commit when you need the bytes gone.
