# Flakeprint — build status

The scope is the private beta defined in the brief and `Flakeprint_Complete_Outperformer_Roadmap.pdf` (Phase 1).
Quarantine and the public Marketplace listing are **out of scope** until after the beta.

Repository: https://github.com/raunaksahahere/flakeprint (public). License: Apache-2.0.

Rules for every session:
- Commits are authored as `raunaksahahere` only, with no AI attribution trailers.
- Never request secret values in chat.
- Ask before publishing to new places or enabling paid services.
- Hosting (Vercel) is deferred: the owner will do it later.

**Overall: M1 ✅ · M2 ✅ · M3 ✅ · M4 ✅ · M5 ✅ locally; hosted deployment deferred by the owner.**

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
- [x] Read-only GitHub App user-to-server OAuth:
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
- [ ] **Later:** quarantine, Marketplace listing.

## Owner setup for the dashboard

Do this when hosting. Never paste secret values in chat.

1. **Register the GitHub App:** GitHub → Settings → Developer settings → GitHub Apps → *New GitHub App*.
   - Name: e.g. `Flakeprint`. Its slug (the URL part) becomes `GITHUB_APP_SLUG`.
   - Homepage URL: your Vercel URL.
   - Callback URL: `https://<your-domain>/api/auth/callback`. For local use, also add `http://localhost:3000/api/auth/callback`.
   - Check **Expire user authorization tokens**.
   - Webhook: **uncheck Active**. The dashboard polls the API.
   - Repository permissions, **all read-only**: *Actions: Read*, *Contents: Read*, *Metadata: Read*. Nothing else. No private key is needed.
   - Where can it be installed: *Only on this account* (private beta).
2. Note the **Client ID** and generate a **client secret**.
3. **Install** the app on the repositories that use the Action.
4. Set the env vars in Vercel (Production + Preview) or in `apps/web/.env.local` (see `apps/web/.env.example`):
   `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`, `GITHUB_APP_SLUG`, `SESSION_SECRET` (`openssl rand -base64 48`), and optionally `APP_URL`.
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
