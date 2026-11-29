# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- **New dashboard design** (from flakeprint-frontend): landing page, Projects Home, Project Overview with same-commit flake cards, commit findings and Live Stress & Check Logs (`GET /api/repos/{owner}/{repo}/logs`), and an Action Inputs page generated from `action.yml`. Sign-in stays GitHub only.
- **Re-run tests on the same commit** (Project Overview and the run page), for users with write access: "Re-run failed jobs" or "Re-run all jobs" of a finished workflow run, with the user's own GitHub token (needs the app's *Actions: Read & write*). GitHub creates the next attempt on the same commit, which Flakeprint compares with the earlier ones.
- **Setup Flakeprint button** (Project Overview of a repo that is not set up yet, and the setup page), for users with write access: opens a pull request with the user's own GitHub token that adds the Flakeprint step and the permissions it needs to the workflow job that runs the tests. Comments and formatting in the file are kept, the edited file is checked before it is committed, and nothing is merged automatically. When the workflow cannot be edited safely it says why and the manual guide stays. Needs the GitHub App's *Workflows: Read & write* permission.
  - When no workflow runs tests yet, it creates `.github/workflows/flakeprint.yml` instead: checkout, the toolchain, dependency install, the tests with report output, then Flakeprint. Node (npm, pnpm, Yarn; Vitest, Jest with jest-junit, `node --test`, Playwright), Python (pip, Poetry, uv; pytest), Go, Maven, Gradle and .NET are recognised from the repository's root files.

## [0.10.0] - 2026-11-29

### Added
- `POST /api/v1/fix` (backend): an AI fix proposal for one flaky test. The caller sends the recorded facts, the test file's path and its content, and gets back `{ summary, edits: [{ search, replace }], rationale, confidence }` with `aiStatus`. It uses the same models as explanations (local model first, then Gemini) and a JSON schema. It is public like `/api/v1/explain` and counts against the `ai` limit; cached proposals don't count. Every request is audited as `fix-proposal`. The backend writes nothing: the caller checks that the edits apply and opens any pull request itself.
- **Repo actions in the dashboard**, for signed-in users with write (push) access to the repository. Everything runs with the user's own GitHub token, and every Server Action re-checks the session and push permission on the server. Users without push access see a note instead of the buttons.
  - **Sync** (Runs page): asks the backend (`FLAKEPRINT_BACKEND_URL`) to re-read the data branch.
  - **Run stress** (Runs page): dispatches `stress.yml` with `runs` (1–10, default 5) on a validated ref (default: the default branch).
  - **Propose fix** (test page, flaky tests only, button only): sends the facts and the test file (≤ 400 lines, ≤ 40,000 characters) to the backend's `POST /api/v1/fix`. If every edit applies cleanly, it opens a **draft** PR labelled `flakeprint-fix` from a `flakeprint/fix-<idHash>` branch. Otherwise it opens an issue. It does nothing if the test was already proposed (marker `<!-- flakeprint-fix:<idHash> -->`), if the user has reached their open fix PR limit, or if the AI is down. Nothing is ever merged automatically.
  - **Max open fix PRs** (Repositories page): each user sets their own limit (0–50, default 10), stored in the `fp_prefs` cookie.
  - Runs page logs: the latest stress runs and the PRs and issues labelled `flakeprint-fix`.
  - The open-fix-PR limit counts the user's open `flakeprint-fix` PRs in every repository, not just the current one.
  - Model text in PR and issue bodies is neutralised: `@`-mentions don't ping anyone, and HTML comments can't plant a fake "already proposed" marker.

### Changed
- The dashboard's GitHub App now needs **Read & write** for Contents, Pull requests, Issues and Actions (Metadata: Read). See BUILD_STATUS.md → "Owner setup". Without the upgrade, reading still works and the actions say which permission is missing.

## [0.9.1] - 2026-11-29

### Fixed
- Self-hosted model (`LOCAL_LLM_URL`): requests now send `think: false`. Hybrid-thinking models such as MiniCPM5 otherwise spent the whole token budget on hidden reasoning and never produced the JSON answer, so most explanations fell back to Gemini after a long wait.
- Self-hosted answers are capped at 3072 tokens, so a model that starts repeating itself fails fast (about 30 s on a laptop GPU) and falls back, instead of holding the request until the 120 s timeout.

## [0.9.0] - 2026-11-28

### Added
- **Self-hosted AI model.** Set `LOCAL_LLM_URL` (plus `LOCAL_LLM_KEY`, `LOCAL_LLM_MODEL`) and explanations come from your own model through Ollama's `/api/chat`, with the same JSON schema enforced. If it is unreachable or its answer does not fit the schema, Gemini is used; with neither, the facts still come back with "AI is down".
- `scripts/local-llm-proxy.mjs`: bearer-key gate in front of a local Ollama for exposing it through a tunnel. Only `POST /api/chat` is forwarded, always to the configured model.
- Explanations can include `suggestedChanges`: code or config changes worth trying, each tied to a hypothesis. Shown in the web app and MCP output for a human to review; nothing is applied or merged automatically.

## [0.8.1] - 2026-11-28

### Fixed
- `analyze_reports` (MCP) and `POST /api/v1/analyze`: each report can carry `attempt` (1, 2, …). Attempts become separate executions of the same commit and settings, so a failed run and its passing re-run are a same-commit FAIL→PASS flip (*confirmed flaky*). Before, all uploaded reports were merged into one attempt and the flip was missed.
- `explain_test` (MCP) no longer times out when Gemini is slow (it can take over a minute, longer than many MCP clients wait). It waits at most 40 s, then returns the observed facts with `aiStatus: "pending"`; generation continues and is cached, so asking again returns the hypotheses. Concurrent requests for the same evidence share one Gemini call. REST: `POST …/tests/{idHash}/explain?wait=N` (seconds, up to 55).

## [0.8.0] - 2026-11-28

### Added
- **MCP server**, so AI assistants can call Flakeprint directly. Tool definitions are shared (`packages/mcp`) by two transports:
  - **Hosted:** `POST /mcp` on the backend (Streamable HTTP, stateless JSON, CORS). Public like the REST API: it goes through the same handlers, so validation, rate limits and the audit log (actor `mcp`) are the same. Cookies are ignored, so MCP calls are never admin calls.
  - **Local:** `flakeprint mcp` (stdio), with `--cwd`, `--backend URL` / `FLAKEPRINT_BACKEND_URL` and `--no-run`.
- Hosted tools: `list_repos`, `analyze_reports`, `repo_overview`, `list_tests`, `get_test`, `explain_test` (observed facts plus optional Gemini hypotheses in a separate section; "AI is down" still returns the facts), `repo_report` (Markdown/JSON reliability report), `repo_analytics`, `org_overview`, `sync_repo`, `start_stress_run`, `get_job`, `create_ticket`. Prompts: `flaky_test_report`, `explain_flaky_test`. Tests can be named by idHash or by part of their name.
- Local tools: `analyze_local_reports`, `local_report` (Markdown/JSON/PDF), `run_tests` (stress or retry on your machine), `doctor`, `setup_workflow`, `propose_quarantine`.
- `flakeprint-mcp.mcpb` (MCP Bundle for Claude Desktop), its SHA-256 and a `server.json` for the official MCP Registry (`io.github.raunaksahahere/flakeprint`) are attached to each release. `docs/mcp.md` has client setup for Claude, Cursor, VS Code and ChatGPT.

## [0.7.0] - 2026-11-28

### Added
- PDF reliability report: summary tiles, tests that need attention (broken, flaky, recovered) ranked by severity with flake rate and 90% credible interval, where CI time goes, and every tracked test, with page numbers. Dashboard: **PDF report** next to the CSV/JSON export (`/api/repos/{owner}/{repo}/export?format=pdf`, same access rules). CLI: `flakeprint report --format pdf --out report.pdf`.
- Built-in, dependency-free PDF writer in `@flakeprint/core` (standard Helvetica fonts, compressed pages; non-Latin characters are transliterated or replaced).

## [0.6.0] - 2026-11-28

### Changed
- The backend API is public: no API keys. Anyone can analyse reports, read history, ask for AI explanations, start stress runs and open tickets. `FLAKEPRINT_API_KEYS` and the dashboard's `FLAKEPRINT_BACKEND_KEY` are gone.
- Admin is **Sign in with GitHub** (`/admin`, OAuth App via `GITHUB_OAUTH_CLIENT_ID` / `GITHUB_OAUTH_CLIENT_SECRET`), limited to the logins in `FLAKEPRINT_ADMINS`. The backend stores no users or GitHub tokens, only a signed 12-hour cookie. Admin writes need a per-session CSRF token. The admin page shows the audit log and runs retention.
- AI is optional: without `GEMINI_API_KEY`, or when Gemini fails, explanations say "AI is down" (`aiStatus: "down"`) and still return the recorded facts instead of an error.

### Security
- Hourly limits per client IP and overall for AI, stress, tickets, sync and analyze (`429` with `Retry-After`). Admins are not limited.
- Public stress runs may set only `runs` (1–10) and `ref`; a custom command, directory or report glob needs an admin, because it runs on the repository's Actions runners.
- Storing uploaded results (`analyze` with `store`, `ingest`) is admin-only.
- Ticket requests are deduplicated per test and provider.

## [0.5.0] - 2026-11-28

### Changed
- AI explanations now use Google Gemini (`gemini-3.8-flash` by default, set `FLAKEPRINT_AI_MODEL` to change) through the official `@google/genai` SDK with a JSON response schema. Configure `GEMINI_API_KEY` instead of `ANTHROPIC_API_KEY`. Facts and AI hypotheses stay separate, and explanations are still cached per evidence hash.

## [0.4.1] - 2026-11-28

### Fixes
- `flakeprint stress` on macOS: per-run temp directories are resolved through `/private/var`, so test IDs no longer differ between runs (found on the live demo's macOS stress leg).

## [0.4.0] - 2026-11-28

### Backend (`backend/`, deployable on Render via `render.yaml`)
- `POST /api/v1/analyze`: analyse uploaded reports in any supported format with the same detector, optionally against mirrored history, plus a flake-risk estimate.
- GitHub webhook ingestion (`X-Hub-Signature-256` verified, idempotent per delivery) and on-demand sync mirror the `flakeprint-data` branch into SQLite; direct shard ingestion for other CI systems.
- REST API: repo overview, per-test stats and advice, analytics; org-wide overview across repositories.
- Stress orchestration: dispatches the reusable `stress.yml` matrix on GitHub runners and tracks the run.
- Optional AI explanations (Claude Opus 5.5, structured output, server-side fallbacks): hypotheses with evidence for and against, investigation steps and caveats — kept separate from the observed facts, never presented as a diagnosis, cached per evidence hash.
- Jira and Linear issue creation; API keys with roles (viewer/analyst/maintainer/admin) and repository scopes, stored as hashes; audit log of every write and AI call; retention.
- Status page, `/healthz`, Docker image checked in CI.

### Dashboard
- Explain page per test: observed facts, then the optional AI explanation from the backend (`FLAKEPRINT_BACKEND_URL`, `FLAKEPRINT_BACKEND_KEY`).

### Fixes
- The reusable stress workflow downloads the latest CLI release when called with a major tag (`@v0`).

## [0.3.0] - 2026-11-28

### Dashboard v2 (M9)
- Repo overview, flaky/broken/all test lists (search, state filter, sortable columns, `/` shortcut), per-test page (stable ID with copy, CODEOWNERS owner, flake rate with credible interval, run timeline, duration sparkline, fingerprints, commit and environment history), failed-vs-passed comparison with output diff and environment differences, analytics (daily/weekly/monthly, branches, settings, OS, before/after, flake debt and CI cost), setup wizard (detects workflows, frameworks and report paths, generates YAML, validates), CSV/JSON export, light/dark toggle (`t`), skip link and focus styles.

### Quarantine (M10)
- `.flakeprint/quarantine.yml` with owner, approver, expiry, fingerprint guard, issue and evidence links; repo limits; branch policies (`off | report | enforce`).
- Quarantined tests keep running; under `enforce` a failed test step passes only when every failure is covered, and the original outcome is kept (`original-outcome`, summary, history).
- Warnings when a quarantined test fails with a different fingerprint; expired entries stop applying and escalate.
- `mode: quarantine-propose` opens one PR for tests that flipped on ≥ 2 commits. pytest plugin; `go test -skip` and JSON exports.

### Ownership, issues, notifications (M11)
- CODEOWNERS parsing; one issue per flaky test (assign owners, labels, GitHub Projects v2), comments on new evidence, reopen on recurrence.
- `mode: digest`: weekly digest issue, verified-recovery closing, overdue labels and escalation, `badge.json` for a shields.io badge.
- `notify`: Slack, Teams, Discord and generic webhooks; first-time events only, severity filter, burst summary.

### Smart retry (M12)
- `flakeprint retry`: per-test limit, budget, backoff, skips deterministic and mass failures; merged report keeps every original failure as `<flakyFailure>`; retry time, CI minutes and cost in `.flakeprint/retry/summary.json`.

### Root cause (M13, part)
- Immutable, content-addressed evidence capsules on the data branch; reviewer assistant with explained recommendations (never decides merges); pattern categories (timeout, race, network, randomness, setup, infrastructure, resource, assertion); flake debt; verified recovery.

### Developer experience (M14)
- `flakeprint` CLI: record, analyze, preview, report, quarantine, retry, stress, doctor, init, config, uninstall. Attached to every release as `flakeprint.mjs`.
- `flakeprint stress`: the suite N times across Docker images, env vars and CPU/memory limits (or locally); reusable `.github/workflows/stress.yml` for Linux/Windows/macOS runners.
- `.flakeprint.yml` with documented defaults (`docs/configuration.md`).

### Integrations (M15, part)
- Native formats: CTRF, `go test -json`, TRX, NUnit, xUnit.net, TestNG, Cucumber JSON, Robot Framework, Mocha JSON.
- CLI recording from GitLab CI, Jenkins, CircleCI, Buildkite, Azure Pipelines and Bitbucket Pipelines.
- Merge-queue (`merge_group`) context and a flake-risk estimate (`flake-risk` output and comment section).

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

[0.5.0]: https://github.com/raunaksahahere/flakeprint/releases/tag/v0.5.0
[0.4.1]: https://github.com/raunaksahahere/flakeprint/releases/tag/v0.4.1
[0.4.0]: https://github.com/raunaksahahere/flakeprint/releases/tag/v0.4.0
[0.3.0]: https://github.com/raunaksahahere/flakeprint/releases/tag/v0.3.0
[0.2.0]: https://github.com/raunaksahahere/flakeprint/releases/tag/v0.2.0
[0.1.0]: https://github.com/raunaksahahere/flakeprint/releases/tag/v0.1.0
