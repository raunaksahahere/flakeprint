# Flakeprint

Flakeprint finds tests that fail and then pass on unchanged code. It runs as a GitHub Action after your tests, keeps its history on a `flakeprint-data` branch in your own repository, and links every finding to the exact runs behind it.

> Status: private beta (v0.x). See [BUILD_STATUS.md](BUILD_STATUS.md) and [CHANGELOG.md](CHANGELOG.md).

## Quickstart

```yaml
permissions:
  contents: write   # only used to push history to the flakeprint-data branch
  actions: read     # optional: exact job links instead of run-attempt links

steps:
  - uses: actions/checkout@v7
  - id: tests
    run: npm test            # anything that writes JUnit XML
  - uses: raunaksahahere/flakeprint@v0
    if: ${{ !cancelled() }}
    with:
      results: "**/junit*.xml"
      test-outcome: ${{ steps.tests.outcome }}
      matrix: ${{ toJSON(matrix) }}
```

To see it work, run the workflow. When it fails, click **Re-run failed jobs**. The job summary of the second attempt shows the tests that flipped between attempts.

### Inputs

| Input | Default | Purpose |
|---|---|---|
| `results` | `**/junit*.xml` and `**/TEST-*.xml` | Glob(s) of JUnit XML reports, one per line |
| `mode` | `both` | `record`, `analyze` or `both` |
| `test-outcome` | | `steps.<id>.outcome`. When it is `failure`, the Flakeprint step fails too |
| `matrix` | | `toJSON(matrix)`, so each matrix leg is compared only with itself |
| `settings` | | Extra settings that must match, e.g. `suite=unit` (needed when one job records two suites) |
| `data-branch` | `flakeprint-data` | Branch that stores history |
| `dry-run` | `false` | Analyse without writing |
| `fail-on-test-failure` | `true` | Fail this step when `test-outcome` is `failure` |
| `fail-on-error` | `false` | Fail if Flakeprint itself can't record (by default it warns) |
| `broken-min-runs` | `2` | Consecutive failures needed to call a test broken |
| `recovery-runs` | `5` | Consecutive passes needed after a failure to call a test healthy |
| `history-limit` | `200` | Shards from other commits loaded for context |
| `max-push-attempts` | `6` | Retries when concurrent jobs race to push |
| `report-path` | `$RUNNER_TEMP/flakeprint-report.json` | Where the JSON report is written |
| `pr-comment` | `auto` | `auto`, `always` or `off`. One sticky PR comment, edited in place. Needs `pull-requests: write` |
| `status-check` | `off` | `off`, `warn` or `block`. A `flakeprint` commit status; `block` fails only on regressions, never on flaky tests, and never when Flakeprint is down. Needs `statuses: write` |
| `comment-preview` | | Write the PR comment Markdown to this path (any event, including dry-run) |
| `partial-clone` | `false` | Fetch the data branch without blobs; read only the shards needed |
| `follow-renames` | `true` | History follows renamed or moved tests (heuristic) |
| `retention-days`, `compact-grace-days`, `delete-tests`, `delete-runs`, `delete-shas`, `squash-history` | | Used with `mode: compact`; see [Storage](#storage-compaction-and-deletion) |

Outputs: `report-path`, `shard-path`, `write-status`, `settings-key`, `tests`, `confirmed-flaky`, `suspected-flaky`, `new-failures`, `broken`, `comment-preview`.

### Pull request comment and status check

```yaml
permissions:
  contents: write
  actions: read
  pull-requests: write   # sticky comment
  statuses: write        # flakeprint commit status
# …
  - uses: raunaksahahere/flakeprint@v0
    if: ${{ !cancelled() }}
    with:
      test-outcome: ${{ steps.tests.outcome }}
      status-check: block   # fail the status on regressions only
```

The comment groups findings as **regression**, **new flake**, **known flake** and **recovery**, each with the commit, fingerprint, and links to the failed and the passed attempt.

### Storage, compaction and deletion

Run `mode: compact` on a schedule (see `.github/workflows/flakeprint-compact.yml`). It rolls finished months into `snapshots/YYYY/MM.ndjson.gz`, applies `retention-days`, and removes `delete-tests` / `delete-runs` / `delete-shas` from all history; `squash-history: true` also rewrites the branch to one commit. Measurements: [docs/storage.md](docs/storage.md).

### Flake-rate score

Each test gets a Beta-Binomial flake-rate estimate (Jeffreys prior) with a 90% credible interval, counted only on commits where the test also passed with the same settings, so real regressions don't inflate it. The [simulation study](docs/simulation.md) shows zero false positives across every configuration tested.

## How it decides

Flakeprint only compares executions of the **same test** on the **same commit** with the **same test settings**. Test settings are the workflow file, job, matrix values, runner OS and architecture, plus the optional `settings` input.

| State | Rule |
|---|---|
| confirmed flaky | It both failed and passed in separate attempts or runs on the same commit and settings (FAIL→PASS, PASS→FAIL, FAIL→PASS→FAIL, …). |
| suspected flaky | It passed only after the test framework re-ran it inside one attempt (for example Surefire `flakyFailure`). |
| new failure | It failed once with no same-commit evidence of flakiness. A first failure is never called flaky. |
| broken | It failed in every execution: at least `broken-min-runs` consecutive failures with no pass between them. |
| recovering | It passes now, but it failed on earlier commits and has fewer than `recovery-runs` consecutive passes. |

Retries of the same workflow run (`run_attempt`) are labelled `retry`. Other workflow runs on the same commit are labelled `independent`. Results from a different commit or from different settings are shown for context, but they never count as flakiness evidence.

## Dashboard

`apps/web` is a Next.js dashboard. You sign in with a read-only GitHub App and see only the repositories that both the app installation and you can access. The live run page shows real GitHub job and step progress. When the Flakeprint report for that attempt lands, it shows inputs, counts, error fingerprints and links to both attempts. It has no database: everything is read from the GitHub API and the `flakeprint-data` branch. For GitHub App setup, see [BUILD_STATUS.md](BUILD_STATUS.md#owner-setup-for-the-dashboard).

## Privacy and security

- History is stored as gzip NDJSON shards in your repo, at `runs/YYYY/MM/<sha>/<run_id>-<attempt>-<jobKey>.ndjson.gz`. Each job attempt gets its own file, so parallel jobs never conflict.
- Error text has secrets redacted (tokens, keys, JWTs, credentials in URLs, `password=` values) and is truncated *before* it is stored.
- The token goes to git as an HTTP header through environment config. It is never put in URLs, argv or `.git/config`.
- Pull requests from forks run read-only.
- Untrusted test names and output are escaped in summaries.
- The dashboard's GitHub App is read-only: Actions, Contents and Metadata.

## Development

```bash
corepack enable
pnpm install
pnpm check   # typecheck, unit tests, bundle, end-to-end test of the bundled action, dashboard acceptance tests
```

| Path | What it is |
|---|---|
| `packages/core` | Parser, identity, fingerprints, shards, classification |
| `packages/action` | The GitHub Action; bundled to `dist/index.js`, which is committed |
| `apps/web/src` | Next.js dashboard: `app/` (routes only), `features/{auth,repos,runs}` (logic + components per feature), `lib/` (GitHub client, config), `components/ui/` (Badge, Panel, Table), `styles/` |
| `demo/` | Deterministic demo suite, used by `.github/workflows/flakeprint-demo.yml` |

See [RELEASING.md](RELEASING.md) for how releases are cut.

## License

[Apache License 2.0](LICENSE). See [NOTICE](NOTICE).
