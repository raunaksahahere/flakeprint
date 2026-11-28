# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [0.2.0] - 2026-11-28

### Pull requests (M6)
- One sticky PR comment, edited in place: findings grouped as regression, new flake, known flake or recovery, with commit, fingerprint and links to the failed and passed attempts (`pr-comment`).
- A `flakeprint` commit status with `status-check: off | warn | block`. `block` fails only on regressions, never on flaky tests, and never when Flakeprint itself could not analyse.
- `comment-preview` writes the comment Markdown to a file on any event, including dry-run.
- Merge-queue (`merge_group`) and PR head SHA support.

### History analytics (M7)
- Per-test Beta-Binomial flake rate with a credible interval and a plain-language explanation; shown only after a minimum number of runs.
- 7/30/90-day failure rates, first/last failure, last pass, recoveries, duration trends, timeouts.
- Breakdowns by branch, OS, architecture, matrix value, runner image and dependency lockfile hash (recorded in the new optional `env` field of each attempt).
- Change-point detection ("became flaky", "recovered"), CI impact (blocked attempts, blocked PRs, CI minutes lost) and a severity ranking.
- Simulation study with known flake rates: `docs/simulation.md` (precision 100%, recall 97–99% with one or more re-runs).

### Scale and reliability (M8)
- `mode: compact`: monthly snapshots, `retention-days`, `delete-tests` / `delete-runs` / `delete-shas`, and `squash-history`. Example workflow: `.github/workflows/flakeprint-compact.yml`.
- `partial-clone: true` fetches trees only and reads just the shards needed.
- History follows renamed or moved tests (`follow-renames`).
- GitHub API backoff on 403/429/5xx in the Action and dashboard; dashboard `/api/health`; truncated data-branch trees are read month by month.
- Storage and overhead measurements: `docs/storage.md`.

## [0.1.0] - 2026-11-28

First private-beta release.

### Action (`uses: raunaksahahere/flakeprint@v0`)
- Reads JUnit XML after your tests. Supported formats: pytest, jest-junit, vitest, Go (go-junit-report / gotestsum), Maven Surefire, Playwright, the Node.js test runner and generic JUnit.
- Gives each test a stable ID across runners and operating systems. Secrets are redacted from error text before storage, and each failure gets an error fingerprint (with SimHash for near-duplicates).
- Records every job attempt on the `flakeprint-data` branch as its own compressed shard. Concurrent jobs are safe (re-fetch and retry on push races), and recording the same attempt twice writes once.
- Compares only the same test on the same commit with the same settings (workflow, job, matrix, OS/arch, extra settings).
- Classifies tests as confirmed flaky, suspected flaky, new failure, broken, recovering or healthy. Every finding links to the exact runs and attempts behind it.
- Writes a job summary, warning annotations and a JSON report (`flakeprint-report.json`).
- Keeps the real test exit status. When `test-outcome` is `failure`, the Flakeprint step fails too.
- Pull requests from forks, `dry-run` and read-only tokens analyse without writing.

### Dashboard (`apps/web`, Next.js; hosting not yet set up)
- Sign-in through a read-only GitHub App (OAuth with state and PKCE, encrypted session cookie, token refresh).
- Repository picker that lists only the repositories both the app installation and the user can access.
- Live run page with real GitHub job and step progress. When a report arrives it shows inputs, counts, error fingerprints and links to both attempts.
- Test history stays in GitHub. The dashboard has no database.

### Demo
- A deterministic demo suite: one test fails only on run attempt 1, a control test is always broken, and one test always passes.

[0.2.0]: https://github.com/raunaksahahere/flakeprint/releases/tag/v0.2.0
[0.1.0]: https://github.com/raunaksahahere/flakeprint/releases/tag/v0.1.0
