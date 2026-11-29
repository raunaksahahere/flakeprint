# Flakeprint — build status

The scope is the private beta defined in the brief and `Flakeprint_Complete_Outperformer_Roadmap.pdf` (Phase 1).
Quarantine was built in M10. The public Marketplace listing is done by the owner.

Repository: https://github.com/raunaksahahere/flakeprint (public). License: Apache-2.0.

Rules for every session:
- Commits are authored as `raunaksahahere` only, with no AI attribution trailers.
- Never request secret values in chat.
- Ask before publishing to new places or enabling paid services.
- Hosting (Vercel) is deferred: the owner will do it later.

**Overall: M1–M16 ✅ (owner-only items open: Render + Vercel deploys, GitHub OAuth App, Marketplace listing) — latest release v0.8.1, listed on the MCP Registry.**

## Milestone checklist

### M1: Parser and matching rules (`packages/core`) ✅
- [x] JUnit XML parser. Supported formats: pytest, jest-junit, vitest, go-junit-report, Surefire (`flakyFailure`/`rerunFailure`), Playwright, the Node test runner and generic JUnit. Also handles CDATA, numeric character references and malformed or non-JUnit input.
- [x] Stable test identity across runners and operating systems, with deterministic collision handling. Covered by property-based tests.
- [x] Secrets redacted and text truncated before storage. Error fingerprints plus SimHash near-duplicates.
- [x] Settings key (workflow, job, matrix, OS, arch, extra). Same-commit + same-settings matching, with each execution labelled `first`, `retry` or `independent`.
- [x] States: healthy, new failure, broken, suspected flaky, confirmed flaky, recovering. Also flags missing tests, changed fingerprints and other settings on the same commit.
- [x] Every finding carries evidence: run, attempt and job links, outcome, fingerprint and message.

### M2: Bundled Action and safe history writer ✅
- [x] `action.yml` (node24) at the repo root. The esbuild bundle at `packages/action/dist/index.js` is committed.
- [x] Shards at `runs/YYYY/MM/<sha>/<run_id>-<attempt>-<jobKey>.ndjson.gz`. Writes are append-only, retry on push races, and are idempotent. The token is passed as a header via env config.
- [x] Fork PRs, dry-run and read-only tokens are analysed without writing. Flakeprint never fails a job because it couldn't record (unless `fail-on-error`).
- [x] Job summary, annotations and JSON report. The real test exit status is kept.
- [x] Deterministic demo: a flaky test that fails only on attempt 1, an always-broken control and an always-passing test.

### M3: GitHub login and repository picker (`apps/web`, Next.js 16.4) ✅
- [x] GitHub App user-to-server OAuth (see Owner setup for the write permissions that repo actions use):
  - `state` (constant-time compare, 10-minute TTL) and PKCE S256;
  - `next` paths restricted to same-origin, so no open redirects;
  - session in an AES-256-GCM sealed, httpOnly, SameSite=Lax cookie, with the key derived by HKDF from `SESSION_SECRET`;
  - expired user tokens are refreshed (pages go through `/api/auth/refresh`; the API refreshes inline);
  - sign-out is POST-only with a same-origin check.
- [x] Repository picker: the union of `/user/installations/{id}/repositories` across the user's installations. With a user token, GitHub already returns the installation ∩ user set. Every repo page and API route re-checks membership, and anything else returns 404.
- [x] Conditional requests (ETag, so 304 responses don't use rate limit). Git blobs are cached by SHA because they never change.

### M4: Live run page ✅
- [x] `/repos/{owner}/{repo}/runs/{runId}?attempt=N`. The client polls `/api/repos/.../live` every 4 s while the run is in progress.
  - It shows real job and step status, conclusions and durations from `GET /actions/runs/{id}/attempts/{n}/jobs`.
  - It has an attempt switcher.
- [x] When the shard for that attempt appears on `flakeprint-data`, the page shows:
  - **inputs:** attempts, job, test-step outcome, counts, report files, settings key;
  - the counts per state;
  - **findings:** with explanation, evidence table and links to both attempts and jobs;
  - **error fingerprint clusters.**
- [x] It uses the same analyzer as the Action. Viewing an earlier attempt shows only what was known at that point. History is read from GitHub only; there is no database.

### M5: Acceptance tests and releases ✅ (hosting deferred)
- [x] Acceptance suite runs the production build (`next build` + `next start`) against a mock GitHub (`apps/web/test/mock-github.ts`). It covers:
  - OAuth state and PKCE;
  - forged state, tampered cookie, sign-out CSRF;
  - the installation ∩ user picker, with 404 for repos outside it;
  - live job/step progress → waiting → report, with links to both attempts;
  - token refresh.
- [x] Visual check of the rendered pages in headless Brave over CDP (`apps/web/test/visual-check.ts`): the repo picker, and the run page in light and dark mode.
- [x] CI workflow (`ci.yml`): `pnpm check` plus a stale-bundle guard, plus a dogfood job that records Flakeprint's own core tests.
- [x] Release workflow (`release.yml`), triggered by a tag. It:
  - runs the full check;
  - verifies the committed bundle and that the version matches the tag;
  - creates the release from the CHANGELOG section;
  - moves the major tag `v0`.
- [x] `CHANGELOG.md`, `RELEASING.md` (including Marketplace steps), `LICENSE` (Apache-2.0), `NOTICE`.
- [x] **Real-GitHub acceptance** of the Action: `flakeprint-demo` was run on the repo and the failed jobs re-run. Results are in the session log.
- [ ] **Deferred (owner):** Vercel hosting plus real GitHub App sign-in. Follow the steps below.
- [x] Quarantine (built in M10). Marketplace listing: owner, see M6.

## Remaining roadmap (gap analysis vs `Flakeprint_Complete_Outperformer_Roadmap.pdf`)

Written on 2026-11-28, after v0.1.0. Milestones are in dependency order. Each section number refers to the roadmap PDF; ✅ = done, 🟡 = partly done, ⬜ = not started.

### What is already covered
- **§1 Core detection:** stable IDs, same-commit comparison, the four flip patterns, flaky vs broken, first failure = new failure, parallel-safe idempotent writes, retries labelled separately from independent runs, missing tests, changed fingerprints. ✅
- **§3 Root cause:** fingerprints, SimHash clustering, secret redaction. ✅
- **§4 PR integration:** run, attempt and job links on every finding, job summary, annotations for confirmed flakes. 🟡
- **§10 Security:** minimal token permissions, fork PRs read-only, redaction, encrypted sessions, a GitHub App that writes only on an explicit action by a user with write access. 🟡
- **§11 Developer experience:** 5-line YAML setup, dry-run, deterministic demo. 🟡
- **§18 Phase 1 MVP:** done except evidence-based PR comments and the hosted dashboard.

### M6: Hosting + PR experience (finishes Phase 1)
- [ ] **(owner)** Deploy `apps/web` on Vercel and add the redirect URI to the GitHub App; do one real sign-in and check the run page. *(Owner setup below.)*
- [ ] **(owner)** Marketplace listing, following RELEASING.md.
- [x] One sticky PR comment, updated in place instead of re-posted:
  - all flaky tests grouped, with expandable details;
  - state, commit, fingerprint, and the failed vs passed attempt links;
  - labelled as known flake, new flake, regression or recovery.
  - Needs `pull-requests: write`, which is optional.
- [x] A Flakeprint status check, with a policy of `off`, `warn` or `block`. It must never block when Flakeprint itself is down (§14).
- [x] A `comment-preview` / dry-run output of the PR comment.

### M7: Flakiness score + history analytics (Phase 2, §2)
- [x] A Beta-Binomial flake-rate posterior per test and settings, with a confidence interval and a plain-language explanation of the evidence.
- [x] A configurable minimum number of runs before a score is shown.
- [x] Failure rates over 7, 30 and 90 days, plus first failure, last failure, last healthy run and recovery history.
- [x] Duration trends and timeout tracking over time.
- [x] Failure rates broken down by branch, OS, runner, matrix values, and dependency version (taken from the lockfile hash).
- [x] Change-point detection for "became flaky" and "recovered".
- [x] Ranking by severity, CI impact and how often a test blocks PRs.
- [x] Simulation study: synthetic suites with known Bernoulli flake rates, sweeping thresholds to report precision, recall and detection latency. Publish the report.

### M8: Data-branch scale + reliability (§14, original brief)
- [x] A scheduled compaction workflow that rolls monthly shards into a snapshot (SQLite or Parquet), plus a retention policy and a deletion command.
- [x] Measure storage growth per 1,000 runs and per-run overhead, and document both.
- [x] Partial clone / sparse reads in the Action. Handle `truncated` git trees in the dashboard (list per month instead).
- [x] Rate-limit backoff on GitHub 403/429 responses, and error reporting / health signals for the dashboard.
- [x] Heuristics for renamed or moved tests (ID mapping), so history follows the test.

### M9: Dashboard v2 (§8, §15)
- [x] Repo overview: counts of tracked, healthy, flaky, broken, newly detected, recovered and critical tests; top time-wasting tests; recent activity.
- [x] Per-test page:
  - stable ID, file, owner, state, score and confidence;
  - a run timeline;
  - failure rate and duration trend;
  - fingerprints, commit history and environment history.
- [x] Navigation for flaky tests, broken tests, analytics and settings; search, filters and sorting.
- [x] A comparison view (failed vs passed attempt side by side), a log viewer, expandable stacks, and copyable IDs and fingerprints.
- [x] Analytics: daily, weekly and monthly views; comparisons across branches, suites and environments; CI time lost; before/after a fix.
- [x] CSV, JSON and PDF export (PDF report added in v0.7.0; also `flakeprint report --format pdf`). Keyboard shortcuts, an accessibility pass, guided onboarding, and a light/dark toggle.

### M10: Quarantine (§6; deferred by the original brief until after the beta)
- [x] A `.flakeprint/quarantine.yml` schema:
  - test ID, fingerprint;
  - reason, owner, approver;
  - start date, expiry date;
  - linked issue, recovery criteria, evidence link.
- [x] A bot that opens a PR to add or renew an entry; a human approves it. A test is never quarantined on a single failure.
- [x] Quarantined tests keep running and keep their results. Entries expire automatically, escalate, and need re-review once expired.
- [x] Repo and org quarantine limits, and branch-specific policies.
- [x] A warning when a quarantined test's fingerprint changes ("could be hiding a real regression"), plus an audit history and impact report.
- [x] Runner integrations: a pytest plugin, a Jest/Vitest config helper, and `go test -skip` generation.

### M11: Ownership + issues + notifications (§7, §16, Phase 2)
- [x] Find owners from CODEOWNERS and repo metadata, and map them to teams.
- [x] Create or update GitHub issues, labels and Projects tasks automatically. Track acknowledgment and resolution, and re-evaluate after new commits.
- [x] Track overdue and unresolved time, owner workload and escalation, worded without blaming individuals.
- [x] A weekly digest issue and a README badge.
- [x] Notifications for new flakes, escalations, recoveries, newly broken tests, quarantine expiry and assignments. Channels: Slack, Teams, Discord and generic webhooks (no built-in email; point a generic webhook at an email service), with thresholds and suppression to avoid spam.

### M12: Smart retry (§5)
- [x] Retry individual failed tests when the policy allows, with retry limits, a retry budget and backoff.
- [x] Skip retries for obviously deterministic failure kinds (for example broken tests with a stable fingerprint).
- [x] Keep the original failure: report the original result and the final result separately, and never turn a test green silently.
- [x] Track retry time, CI minutes and estimated cost. Teams can turn retries off.

### M13: Root-cause intelligence + differentiators (§3, §13, Phase 3)
- [x] **Evidence Capsule:** a permanent, immutable record per detection containing:
  - test identity, commit and run IDs;
  - timestamps and fingerprint;
  - source links, comparison method and detector version.
  - It stays even if the classification changes later.
- [x] **Explainable reliability score + reviewer assistant:** recommends investigate / likely environmental / possible regression / known flake / quarantine review / insufficient evidence, with reasons and links. It never decides a merge by default.
- [x] Pattern categories: timeout, race condition, network, randomness, setup, infrastructure.
- [x] Comparisons between successful and failed attempts:
  - log diffs;
  - runtime, environment, dependency, runner and OS differences.
- [x] Optional AI explanation of the evidence: clearly separated from observed facts, offering alternative explanations and investigation steps, and never claiming a diagnosis.
- [x] Flake debt (unresolved flaky tests, age, owner and CI cost as technical debt) and CI time/cost intelligence (reruns, minutes, estimated cost).
- [x] Cross-environment analysis, and recovery verified only after enough stable evidence.

### M14: Developer experience + configuration (§11, §12)
- [x] An npm CLI: `flakeprint record | analyze | quarantine | report`, a health check, and local dry-run with comment preview.
- [x] A config file (`.flakeprint.yml`) covering thresholds, evidence requirements, retries, quarantine, notifications, privacy and redaction, and full-log upload policy. Every setting documented with a default.
- [x] A setup wizard in the dashboard: detect workflows and report paths, generate copyable YAML, validate the setup, show friendly diagnostics.
- [x] Easy install and uninstall, including removing the data branch.
- [x] A separate public demo repository using `@v0`.

### M15: Integrations + scale (§9, Phase 4)
- [x] Native formats beyond JUnit XML: CTRF, `go test -json`, NUnit/xUnit/TRX, TestNG, plus Mocha, Robot Framework and Cucumber natively; RSpec, PHPUnit, WebdriverIO, Rust, Swift and Kotlin through their JUnit XML reporters.
- [x] Other CI providers: GitLab CI, Jenkins, CircleCI, Buildkite, Azure Pipelines, Bitbucket Pipelines.
- [x] Jira, Linear and a REST API.
- [x] Org-wide analytics, access control (v0.6.0: public API + admins via Sign in with GitHub, by owner decision; the dashboard follows GitHub repo permissions), audit logs, retention controls, and a self-hosted deployment guide.
- [x] Merge-queue integration and predictive analysis.
- [x] Webhook ingestion, if added, with signature validation and idempotent duplicate deliveries.

### M16: MCP server for AI assistants (owner request, 2026-11-28)
- [x] Shared tool definitions in `packages/mcp` (`@modelcontextprotocol/sdk` 1.32.2, zod 4.6.7).
- [x] Hosted: `POST /mcp` on the backend (Streamable HTTP, stateless, CORS). It calls the REST handlers in-process (`api()` in `backend/src/app.ts`), so rate limits, validation and audit are the same; never admin.
- [x] Local: `flakeprint mcp` (stdio; `--cwd`, `--backend`, `--no-run`). Local tools run the CLI as a child process so stdout stays clean JSON-RPC.
- [x] Tools: analyze, overview, list/get tests, explain (facts + optional Gemini), repo report, analytics, org, sync, stress, job, ticket; local analyze/report/run_tests/doctor/setup/quarantine. Prompts for report and explanation.
- [x] `flakeprint-mcp.mcpb` (validated with `@anthropic-ai/mcpb` 2.1.2, reproducible SHA-256) and registry `server.json` (validated against the 2025-12-11 schema) attached by `release.yml`.
- [x] Published to the MCP Registry 2026-11-28 (`io.github.raunaksahahere/flakeprint` 0.8.1 latest, active, hosted + mcpb; 0.8.0 also listed). The registry token expires quickly: run `mcp-publisher login github` again before each publish. For later versions: `gh release download v0.8.0 -p server.json`, `mcp-publisher login github`, `mcp-publisher publish`. Set the repo variable `FLAKEPRINT_MCP_URL` first to include the hosted URL (or regenerate with `scripts/mcp-server-json.mjs`).

### Positioning (§17; no code)
- [ ] Before launch, verify claims about competitors and about native GitHub flaky-test support. Measure time saved before advertising it.
- [ ] A "what we learned simulating flakiness" write-up, published after the M7 simulation study.

## Owner setup for the dashboard

Do this when hosting. Never paste secret values in chat.

1. **Register the GitHub App:** GitHub → Settings → Developer settings → GitHub Apps → *New GitHub App*.
   - Name: e.g. `Flakeprint`. Its slug (the URL part) becomes `GITHUB_APP_SLUG`.
   - Homepage URL: your Vercel URL.
   - Callback URL: `https://<your-domain>/api/auth/callback`. For local use, also add `http://localhost:3000/api/auth/callback`.
   - Check **Expire user authorization tokens**.
   - Webhook: **uncheck Active**. The dashboard polls the API.
   - Repository permissions: *Contents: Read & write*, *Pull requests: Read & write*, *Issues: Read & write*, *Actions: Read & write*, *Workflows: Read & write* (only for the Setup Flakeprint button, which edits a file in `.github/workflows`), *Metadata: Read*. Nothing else. No private key is needed.
   - The app writes only when a user with write access to the repository clicks an action (Run stress, Re-run, Propose fix, Setup Flakeprint), using that user's own token; fix PRs are drafts and are never merged automatically. After you raise the permissions, every installation owner must approve them on GitHub before the actions work there; until then the dashboard shows which permission is missing.
   - Where can it be installed: *Only on this account* (private beta).
2. Note the **Client ID** and generate a **client secret**.
3. **Install** the app on the repositories that use the Action.
4. Set the env vars in Vercel (Production + Preview) or in `apps/web/.env.local` (see `apps/web/.env.example`):
   `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`, `GITHUB_APP_SLUG`, `SESSION_SECRET` (`openssl rand -base64 48`), and optionally `APP_URL`.
   Optionally `FLAKEPRINT_BACKEND_URL` (the backend on Render): it is the only backend setting, needs no key, and enables AI explanations, Sync and Propose fix. Run stress and the logs work without it.
5. Vercel project settings:
   - Root Directory `apps/web`, Framework Next.js, Node 24.
   - Install command `cd ../.. && corepack enable && pnpm install --frozen-lockfile`.
   - The default build command is fine.
6. Run it locally with `pnpm --filter @flakeprint/web dev`.

## Session log

### Session 1, 2026-11-27: M1 + M2
- Built `packages/core` (parser, identity, redaction, fingerprints, shards, classification) and `packages/action` (Action, HistoryStore, summary).
- Built the demo and the demo workflow.
- Checks: 66 core tests, 13 action unit tests (including 12 parallel writers), 5 e2e tests of the bundled action.
- Fixed: the job key now covers all settings; `&#10;` is now decoded; protected-branch push errors are now `ReadOnlyError`; the demo reports directory is created.

### Session 2, 2026-11-28: M3 + M4 + M5 (local) + releases

**Changed or created files:**
- `apps/web/`:
  - `package.json`, `tsconfig.json`, `next.config.ts`, `vitest.config.ts`, `.env.example`;
  - `lib/{config,seal,oauth,session,auth,github,repos,runview}.ts`;
  - `app/{layout,page,not-found}.tsx`, `app/globals.css`;
  - `app/repos/page.tsx`, `app/repos/[owner]/[repo]/page.tsx`, `app/repos/[owner]/[repo]/runs/[runId]/page.tsx`;
  - `app/api/auth/{login,callback,refresh,logout}/route.ts`, `app/api/repos/[owner]/[repo]/runs/[runId]/live/route.ts`;
  - `components/LiveRun.tsx`;
  - `test/mock-github.ts`, `test/unit/lib.test.ts`, `test/acceptance/web.test.ts`, `test/visual-check.ts`.
- Root: `LICENSE` (Apache-2.0, official text), `NOTICE`, `CHANGELOG.md`, `RELEASING.md`, `README.md`, `.gitignore`, `package.json` (scripts, license, repository), `pnpm-workspace.yaml` (adds `apps/*`).
- Workflows: `.github/workflows/{ci,release}.yml`. `flakeprint-demo.yml` now uses checkout/setup-node v7.
- `packages/*/package.json` and `demo/package.json`: license changed to Apache-2.0.

**Commands run and results:**
- `pnpm check` → **101 tests pass**: core 66, action unit 13, action e2e 5, web unit 9, web acceptance 8. Typecheck and the `next build` are clean.
- Visual check screenshots: repo picker, run page in light and dark. Rendering is correct.

**Problems found and fixed:**
- `getConfig` env type clashed with Next's `ProcessEnv` augmentation, which broke `next build`. Loosened the type.
- Step rows were centred because they inherited the outer list layout. Fixed the CSS.
- The first CI run failed the tampered-cookie test about half the time. Flipping the last base64url character of the GCM tag changes only padding bits, so it can decode to the same bytes. The tests now flip a middle character of the ciphertext. This was a test bug, not a security gap.
- `next start` children outlived the tests. Servers now start in their own process group, and the group is killed on teardown. Verified that no `next-server` is left running.

**Real-GitHub acceptance (2026-11-28):**
- CI run [46120668958](https://github.com/raunaksahahere/flakeprint/actions/runs/46120668958) is green: `check` and `dogfood` both pass. The dogfood job wrote its shard to `flakeprint-data`.
- Demo run [46120747799](https://github.com/raunaksahahere/flakeprint/actions/runs/46120747799):
  - Attempt 1 failed. That was expected: the flaky test fails and the control fails.
  - After **Re-run failed jobs**, attempt 2:
    - The Flakeprint step failed, so the real test outcome was kept.
    - It raised the annotation *"Flakeprint: confirmed flaky (FAIL→PASS)"* on `demo/test/demo.test.js`.
    - Both shards are on `runs/2026/11/8ad06aa…/` in `flakeprint-data`.
  - Decoding those shards from GitHub gives: `demo flaky` = confirmed-flaky FAIL→PASS, `demo control` = broken FAIL→FAIL, `cart total` = healthy. Both have exact job links (`…/job/140904487822`, `…/job/140904626016`) resolved through `actions: read`.

**Release:** tag `v0.1.0` was pushed. Release workflow run [46120931466](https://github.com/raunaksahahere/flakeprint/actions/runs/46120931466) passed: full check, bundle and version verified. It published [Flakeprint v0.1.0](https://github.com/raunaksahahere/flakeprint/releases/tag/v0.1.0) (not a prerelease, so it can be listed on Marketplace) and moved `v0` → v0.1.0. Consumers use `raunaksahahere/flakeprint@v0`.

### Session 2b, 2026-11-28: dashboard restructure + plain UI

The owner asked for a different frontend file structure and a basic UI. I asked about the shape; they chose `src/` with feature folders, a plainer UI, and commit + push with no release.

New layout in `apps/web/src/`:
- `app/`: routes only, thin pages and route handlers.
- `features/auth/`: `seal.ts`, `oauth.ts`, `session.ts`, `guard.ts` (was `lib/auth.ts`), `UserMenu.tsx`.
- `features/repos/`: `repos.ts`, `RepoList.tsx`, `RunList.tsx`.
- `features/runs/`: `runview.ts`, `format.ts`, `LiveRun.tsx` (now only polling + layout), `JobList.tsx`, `ReportSummary.tsx`, `FindingCard.tsx`, `FingerprintTable.tsx`, `InputsTable.tsx`.
- `lib/`: `github.ts`, `config.ts`.
- `components/ui/`: `Badge.tsx`, `Panel.tsx`, `Table.tsx`.
- `styles/globals.css`: plain, about 15 rules, and the browser's own light/dark colours (`color-scheme: light dark`). There are no stat cards or coloured badges; counts are a table.

Other changes:
- The `@/*` alias now maps to `./src/*` in `tsconfig.json` and `vitest.config.ts`. Files were moved with `git mv`, so their history is kept.
- Checks: `pnpm check` passes all 101 tests. Screenshots of the repo picker and the run page (light and dark) are correct. No `next-server` is left running.

**Next unfinished checks (owner):**
1. Hosting: register the GitHub App and deploy `apps/web` to Vercel (see "Owner setup"). Then sign in for real and open the demo run page for run 46120747799.
2. When ready, list on Marketplace by following RELEASING.md.
3. Optional: set the repo description and topics on GitHub (e.g. `github-actions`, `flaky-tests`, `testing`, `ci`).

### Session 3, 2026-11-28: M6–M15 (v0.2.0, v0.3.0)

Done (all in `pnpm check`: core 159, action 29 unit + 8 e2e, cli 6, web 12 unit + 9 acceptance):
- M6 sticky PR comment, `flakeprint` commit status (off/warn/block), comment preview, merge_group context.
- M7 Beta-Binomial flake rate, windows, breakdowns, change points, impact ranking; `docs/simulation.md`.
- M8 monthly snapshots, retention, deletion + squash, partial clone, rename following, API backoff, `/api/health`; `docs/storage.md`.
- M9 dashboard v2 (overview, test lists, per-test page, compare, analytics, flake debt, setup wizard, CSV/JSON export, theme toggle).
- M10 quarantine file, enforce/report, fingerprint guard, expiry escalation, `quarantine-propose` PRs, pytest plugin.
- M11 CODEOWNERS, issues (+Projects), weekly digest, badge.json, Slack/Teams/Discord/webhook notifications.
- M12 `flakeprint retry` (keeps original failures as flakyFailure).
- M13 (part) evidence capsules, reviewer assistant, pattern categories, attempt comparison, flake debt, verified recovery.
- M14 (part) CLI (record/analyze/preview/report/quarantine/retry/stress/doctor/init/config/uninstall), `.flakeprint.yml` + `docs/configuration.md`, setup wizard, `flakeprint stress` (Docker images × env × CPU; verified with node:22/24-alpine), reusable `stress.yml` workflow.
- M15 (part) CTRF, go test -json, TRX, NUnit, xUnit, TestNG, Cucumber, Robot, Mocha formats; GitLab/Jenkins/CircleCI/Buildkite/Azure/Bitbucket detection; flake-risk prediction.

### Session 4, 2026-11-28: backend + v0.4.0
- `backend/` (Node 24, `node:sqlite`, esbuild bundle, `backend/Dockerfile`, `render.yaml` at the root and in `backend/`): analysis API, signed + idempotent GitHub webhooks, history mirror, REST + org analytics, stress dispatch, AI explanations (Gemini `gemini-3.8-flash` via `@google/genai`, JSON-schema output, facts kept separate, cached), Jira/Linear, hashed API keys with roles/scopes, audit log, retention, status page. 7 tests with mocked GitHub/Claude/Jira/Linear. Image built and smoke-tested locally (`/healthz`, analyze, status page); CI job `backend-image` builds it.
- Dashboard explain page (facts first, optional AI section via the backend); acceptance test with a fake backend.
- Fixed: reusable `stress.yml` downloaded a non-existent `v0` release.
- `pnpm check`: 230 tests pass.

Live demo (2026-11-28): https://github.com/raunaksahahere/flakeprint-demo (public, uses `@v0`).
- ci run 46136232441: attempt 1 failed; after "Re-run failed jobs", attempt 2 marked "payment webhook arrives before timeout" confirmed flaky (FAIL→PASS), wrote an evidence capsule, opened issue #1, and set the commit status "0 regression(s), 1 flaky".
- stress workflow (reusable `stress.yml@v0`, 4 runs × TZ=UTC/Asia/Kolkata): Linux and macOS find 2 confirmed-flaky + 1 environment-dependent; Windows finds 2 confirmed-flaky + 0 (Node on Windows ignores IANA TZ). The first run exposed a macOS temp-dir symlink bug, fixed in v0.4.1.
- digest: issue #2 and `badge.json` ("1 of 4").

### Session 5, 2026-11-28: public backend + GitHub admin sign-in (v0.6.0)
- API keys removed; every endpoint is public except admin. Admin is GitHub OAuth sign-in (`/admin`, `/auth/github`, signed cookie, no session table, token dropped after reading the login) limited to `FLAKEPRINT_ADMINS`, with CSRF on admin writes.
- Hourly per-IP and total rate limits for AI/stress/tickets/sync/analyze; public stress can't change the command; ticket dedup; "AI is down" fallback without a key or on Gemini errors.
- Backend tests: 9 (OAuth flow, admin/non-admin, CSRF, tampered cookie, stress inputs, 429, ticket dedup, AI down).

Owner to do:
1. Create a GitHub OAuth App (callback `https://<service>.onrender.com/auth/github/callback`).
2. Render: Blueprints → New → this repo; set `GITHUB_TOKEN`, `GITHUB_OAUTH_CLIENT_ID`, `GITHUB_OAUTH_CLIENT_SECRET`, `GITHUB_WEBHOOK_SECRET`, optional `GEMINI_API_KEY` (`FLAKEPRINT_ADMINS` and `FLAKEPRINT_SESSION_SECRET` come from the blueprint). See backend/README.md.
3. Vercel for `apps/web` (see "Owner setup"), plus `FLAKEPRINT_BACKEND_URL`.
4. Marketplace listing per RELEASING.md.

### Session 6, 2026-11-28: MCP server (v0.8.0)
- Owner decisions: both transports; tools may analyze reports, start stress runs, create tickets and run tests locally; explanations = facts + optional Gemini; release + MCP Registry.
- New `packages/mcp`; backend `/mcp` (REST routes extracted into `api()`); CLI `flakeprint mcp`; `.mcpb` bundle; `scripts/mcp-server-json.mjs`; `docs/mcp.md`.
- Tests: mcp 4 (in-memory client), backend +4 (real Streamable HTTP client: tools/prompts, name resolution, explain facts+AI, report, 429 and ticket dedup through MCP, CORS/405, audit role public), cli +3 (stdio client against the built CLI: local-only vs --backend vs --no-run, analyze/report/setup, stress finds 2 flaky + 1 env-dependent).
- Docker image built; `initialize`, `tools/list`, `tools/call` over HTTP checked with curl.
- Not done here: running `mcp-publisher` (needs the owner's GitHub device login; downloading the binary was not allowed in this session).

### Session 6b, 2026-11-28: live MCP re-check + v0.8.1
- Re-tested every MCP tool against the live Render `/mcp` and the downloaded v0.8.0 `flakeprint.mjs` / `.mcpb` (local tools, stress, PDF, `--no-run`, hosted tools through `--backend`). `start_stress_run` and `create_ticket` were checked for validation only (no real dispatch or ticket).
- Found and fixed: `analyze_reports` merged all reports into one attempt (no same-commit flip) → per-report `attempt`; `explain_test` hit the 60 s client timeout because Gemini took ~85 s on Render → bounded wait (40 s) with `aiStatus: "pending"`, in-flight dedupe and caching. Verified live: two attempts → confirmed flaky; explain returned pending at 40 s and the cached hypotheses (3) on a later call.
- Note: the free Render plan keeps the DB in /tmp, so each deploy empties it; run `sync_repo` again after a deploy.

### Session 7, 2026-11-29: new frontend integrated into the dashboard
- Source: github.com/BlaZe08-Dev/flakeprint-frontend (Vite + React, sample data only). Landing page from branch `oishipaul45-engineer/work` (dark brand theme); dashboard + logs from `main`. Ported into `apps/web` (Next.js) so it uses the real GitHub App sign-in and real history.
- Routes: `app/(landing)/` → `/` with `styles/landing.css`; `app/(app)/` → `/repos/**` and `/inputs` with `styles/dashboard.css` and the new shell (`features/shell/`: left rail, search bar, page loader). Pages link with plain `<a>`, so each page load carries only its own stylesheet.
- Removed from the frontend because they are not in the product: the username/password sign-in modal (now "Sign in with GitHub" → `/api/auth/login`), import/add-workflow modals that edited local state (now: GitHub App install page, and the real setup page as "Quickstart YAML"), the hard-coded proxy account, "Active Contributors", fake deltas (+2.4 %, +3 %, +7 %), the unmeasured ROI numbers on the landing story (−42 %, 20m+, 3×) and the stale "223 checks / v0.3" text. The landing's mini dashboard is labelled "Example data".
- Real data: Projects Home = accessible repos with healthy rate, flaky/broken counts, shards, cross-project findings and recent failures; Overview = same-commit flake cards, tracked-state cards and "Commit Findings" from `analyze()` over the 10 most recent commits (`features/dashboard/summary.ts`), healthy rate, recovery streak, attempt activity. Live Stress & Check Logs = new `GET /api/repos/{owner}/{repo}/logs` (workflow runs, stress-workflow runs, running jobs + current step, recorded attempts, flips), polled every 5 s while a run is in progress, 30 s otherwise. Action Inputs page generated from `action.yml` (`scripts/action-inputs.mjs`, unit test checks it is current).
- The existing product pages (tests, test, explain, compare, analytics, runs, run, setup) keep their content and are restyled. The light/dark theme toggle was dropped (the new design has a fixed palette). New dependency: `framer-motion` 14.14.0 (landing story).
- Rebased onto v0.10.0 (repo actions, Propose fix): the actions/stress panels stay on Runs, Propose fix on the test page, fix-PR preferences on Projects Home; the landing states when Flakeprint writes.
- `pnpm check` passes: 267 tests after the rebase (251 before it) (web unit 13, web acceptance 9 incl. logs API 200/401/404, inputs page, no password form). Visual check (`apps/web/test/visual-check.ts`) rendered landing, home, overview, run, tests, test, analytics, setup, inputs at 1280 px.

### Session 7b, 2026-11-29: re-run tests on the same commit
- Owner request: tests that already ran can be run again on the same project. Server Action `rerunTests` (`features/actions/actions.ts`) + `RerunTests` buttons (`sections.tsx`): "Re-run failed jobs" (hidden when the run succeeded) and "Re-run all jobs" → `POST /actions/runs/{id}/rerun-failed-jobs` or `/rerun` with the user's token. Re-checks session, push access and that the run has finished; needs *Actions: Read & write* (already in the v0.10 app permissions).
- Shown on the Project Overview (latest recorded run) and on every run page.
- Acceptance test: buttons, POST paths with the user token, input validation, cross-origin refusal, success run (no failed-jobs button), in-progress refusal, no push access → nothing written. `pnpm check` passes (268 tests: core 165, web 18 + 16 acceptance, action 29 + 8 e2e, cli 9, mcp 4, backend 19).

### Session 7c, 2026-11-29: Setup Flakeprint button (branch `feat/setup-button`)
- Owner request: instead of sending people to the setup guide, a **Setup Flakeprint** button does the work. Server Action `setupFlakeprint` (`features/actions/actions.ts`) + `SetupFlakeprint` (`sections.tsx`), planner `features/actions/setupPlan.ts`.
- What it does, with the user's own token and only for users with push access: reads `.github/workflows/*.yml` on the default branch, picks the first job with a test step (core `scanWorkflow`), and edits that file line by line (comments and formatting kept): an `id:` on the test step if it has none, the `raunaksahahere/flakeprint@v0` step right after it (`if: !cancelled()`, `results`, `test-outcome`, `matrix` for matrix jobs), and job-level permissions `contents: write`, `actions: read`, `pull-requests: write` merged with what the workflow already grants. The edit is parsed again (`yaml` 2.9.1, same pin as core) and checked before use. Then branch `flakeprint/setup` → commit → a normal (not draft) PR with marker `<!-- flakeprint-setup -->`. Nothing is merged.
- Refuses instead of guessing: no workflow files, no test step, `permissions: read-all`-style scalars, layouts it cannot edit, already set up, or a setup PR already open. Those cases show the reason and keep the manual guide.
- Shown on the Project Overview when the repo has no data branch (replacing the "Open the setup guide" link, which stays as "Prefer to do it by hand?") and at the top of the setup page.
- **Owner action needed:** add *Workflows: Read & write* to the GitHub App, and installation owners must approve it. Without it the button reports "needs Workflows: Read & write" and deletes the empty branch it created.
- `GitHubClient.request/send` now allow `DELETE`.
- Tests: 6 planner unit tests (`test/unit/setupPlan.test.ts`) + 1 acceptance test (PR opened with the user token, file content, duplicate PR, missing Workflows permission, no push access, already set up, a repo with no workflows). `pnpm check` passes: 275 tests.

### Session 7d, 2026-11-29: landing redesign (PR #5) reviewed and merged
- Teammate's PR #5 (new landing: hero with dissolve logo, problem/engine/workspace/playground/closing sections, `lucide-react`) reviewed: GitHub-only sign-in kept, signed-in → Open Dashboard, alerts kept, demo numbers labelled DEMO DATA, CI green. Merged.
- Follow-up fixes (branch `fix/landing-review`): playground terminal used a non-existent `flakeprint inspect` → real `flakeprint stress --runs 3 -- …`; workspace preview nav listed pages that don't exist (Fingerprints, Reliability, Integrations) → the real dashboard pages; preview state FAILED → BROKEN (a real state); restored the "writes only when someone with write access clicks an action, nothing merged automatically" note; pinned `lucide-react` to exact 1.82.0 like every other dependency; removed a stray BOM in `DissolveLogo.tsx`.
- Not changed, worth a later cleanup: `styles/landing.css` repeats some blocks (`body`, `footer` are defined several times); it only loads on the landing route.

### Session 7e, 2026-11-29: Setup Flakeprint from every entry point
- Owner report: the setup still "takes back to the setup guide". Cause: only the Overview of a repo without data and the setup page had the button; the Overview top-bar pill ("+ Add Workflow · Quickstart YAML"), the rail item and the mobile tab were plain links to the guide.
- Now: the Overview top-bar pill **is** the Setup Flakeprint button (`SetupPill`, runs `setupFlakeprint` in place and then links to the PR); with a setup PR open it shows "Setup PR #N · review & merge"; once a workflow uses Flakeprint it is gone. When automatic setup is impossible or the user lacks write access it links to the setup page, which says why.
- Rail item and mobile tab renamed "Setup Flakeprint" / "Setup"; the setup page leads with the button and the copy-the-YAML step is collapsed under "3. Or set it up by hand" (`#by-hand`). Projects Home cards for repos without data say "Setup Flakeprint →".
- `setupStatus()` (`sections.tsx`) is shared by all of them; the action still re-plans on the server. Acceptance test extended (top-bar button opens the PR, PR link replaces it, hidden once set up). `pnpm check` passes: 275 tests.

### Session 7f, 2026-11-29: Setup Flakeprint creates the workflow when there is none
- Owner report (screenshot): a repo with no workflow files showed "Automatic setup is not possible: there are no workflow files". The button could only edit an existing test workflow.
- Now, when no workflow runs tests, the button creates `.github/workflows/flakeprint.yml` (`features/actions/setupNew.ts`): checkout, the toolchain, dependency install, the tests with report output, then the Flakeprint step; triggers push to the default branch, pull_request and workflow_dispatch; permissions contents: write, actions: read, pull-requests: write. The stack is chosen from root files only (`readProject`):
  - Node (npm / pnpm / Yarn 1 / Yarn 2+ via corepack; `.nvmrc`/`.node-version`): Vitest (JUnit reporter), Jest (needs jest-junit), `node --test` (JUnit reporter), Playwright (browsers installed, JUnit), otherwise the `test` script with a note to write JUnit.
  - Python: pip (requirements files or `pip install -e .`), Poetry, uv; pytest `--junitxml`. Go: `go test -json`. Maven / Gradle (Java 21, wrapper if present). .NET: `dotnet test --logger trx` (`global.json` or 10.0.x).
  - Refuses with a reason: Bun, Rust, Jest without jest-junit, no test script, nothing recognisable, an existing `flakeprint.yml` that doesn't run tests.
- Action versions checked against the latest releases on 2026-11-29: checkout v7, setup-node v7, setup-python v7, setup-go v7, setup-java v6, setup-dotnet v6.
- A workflow that already runs tests is still edited, never duplicated (even when it can't be edited safely).
- Tests: `test/unit/setupNew.test.ts` (6) + acceptance case (no workflow + Vitest project → new file, no sha, PR title/body). `pnpm check` passes: 281 tests.
