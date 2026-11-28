# Flakeprint backend

The server side of Flakeprint, deployable on Render (or any Docker host). The Action and the
dashboard work without it; the backend adds what needs a long-running service:

| Capability | Endpoint |
|---|---|
| Analyse uploaded reports (any supported format) with the same detector as the Action | `POST /api/v1/analyze` |
| Mirror a repository's `flakeprint-data` history (GitHub webhook or on demand) | `POST /webhooks/github`, `POST /api/v1/repos/{owner}/{repo}/sync` |
| Ingest shards directly (from the CLI or other CI systems) | `POST /api/v1/repos/{owner}/{repo}/ingest` |
| REST API: overview, per-test stats, analytics | `GET /api/v1/repos/{owner}/{repo}/{overview,tests,analytics}`, `GET …/tests/{idHash}` |
| Org-wide analytics across repositories | `GET /api/v1/orgs/{org}/overview` |
| Orchestrate stress runs across environments: dispatches the reusable `stress.yml` matrix (Linux/Windows/macOS × env) | `POST /api/v1/repos/{owner}/{repo}/stress`, then `GET /api/v1/jobs/{id}` |
| Optional AI explanation of a test's evidence (Gemini 3.8 Flash by default) — facts and AI hypotheses kept separate | `POST …/tests/{idHash}/explain`, `POST /api/v1/explain` |
| Optional AI fix proposal for one test file: search/replace edits for a human to review; nothing is written anywhere | `POST /api/v1/fix` |
| Create a Jira or Linear issue for a flaky test | `POST …/tests/{idHash}/ticket` `{ "provider": "jira" \| "linear" }` |
| Admin: sign in with GitHub, audit log, retention | `GET /admin`, `GET /api/v1/audit`, `POST /api/v1/admin/prune` |
| MCP server for AI assistants (Streamable HTTP, stateless; same rules as the REST API) — see [docs/mcp.md](../docs/mcp.md) | `POST /mcp` |
| Status page and health | `GET /`, `GET /healthz` |

Why not run the test containers on Render itself? A Render service is one container and cannot start
other containers. The backend therefore *orchestrates*: it dispatches the stress matrix to GitHub
Actions runners (real OS diversity), and `flakeprint stress` covers local Docker runs.

## Access

The API is **public**: anyone can analyse reports, read history, ask for an AI explanation, start a
stress run or open a ticket, without a key. Only admin pages need a sign-in.

- **Admin = Sign in with GitHub.** `/admin` sends you to GitHub, and GitHub asks you to authorize the
  app. Only the GitHub logins in `FLAKEPRINT_ADMINS` get admin rights (audit log, prune, storing
  uploaded results, custom stress commands). GitHub keeps the account. The backend stores no users, no
  passwords and no GitHub token: the OAuth token is used once to read your login and is then dropped.
  The sign-in lives in a signed, HttpOnly, SameSite cookie for 12 hours, and admin writes also need a
  per-session CSRF token.
- **Costly calls have hourly limits** per client IP and in total. The defaults are: AI 20/IP and
  200 overall; stress 3/IP and 20 overall; tickets 5/IP and 30 overall; sync 20/IP; analyze 60/IP.
  Admins are not limited. Cached explanations and existing tickets don't count against the limits.
- **Stress runs from the public** may choose only `runs` (1–10) and `ref`. The test command, directory
  and report glob come from the repository's workflow, because they run on its Actions runners.
- **AI is optional.** With `LOCAL_LLM_URL` set, a self-hosted model is asked first; if it is
  unreachable or its answer does not fit the schema, Gemini is used. Without either, or when both fail,
  the response says "AI is down" and still returns the recorded facts.
- GitHub webhooks are verified with `X-Hub-Signature-256` (constant time) and are idempotent per
  `X-GitHub-Delivery`.
- Every write, AI request, stress run, ticket and sign-in is in the audit log, with the GitHub login
  (or `public`) and the client IP.
- AI explanations send only the recorded facts (redacted messages, outcomes, durations, environment
  labels), never source code or tokens. The model is told to give hypotheses, not a diagnosis, and its
  output is shown separately from the observed facts. Results are cached per evidence hash.
- Repeating a ticket request for the same test returns the existing issue instead of a duplicate.
- **Fix proposals** (`POST /api/v1/fix`) get the facts plus the one test file the client sends, and
  return edits only. The backend never touches the repository: the caller checks that each edit
  applies and opens any pull request with its own GitHub token. They use the `ai` limit (cached
  proposals don't count) and are audited as `fix-proposal`.

### Fix proposals

```
POST /api/v1/fix
{ "repo": "owner/name", "facts": <as for /api/v1/explain>, "path": "test/cart.test.js", "content": "<the test file>" }
```

`path` is relative (no `..`, no leading `/`, at most 300 characters); `content` is at most 400 lines
and 40000 characters, with no NUL bytes. Anything else is a 400. The answer:

```
{ "aiStatus": "up" | "down", "model": "…", "servedBy": "…",
  "fix": { "summary": "…", "edits": [{ "search": "…", "replace": "…" }], "rationale": "…", "confidence": "low" | "medium" } | null,
  "disclaimer": "…" }
```

Each `search` should be an exact snippet that occurs once in the file. The backend checks only the
shape of the answer (strings, at most 20 edits, no empty `search`), not that the edits apply. `edits`
may be empty when the model sees no safe change. `aiStatus: "down"` (and `fix: null`) means neither
model gave an answer that fits the schema. The file content, test names and error messages go to the
model as untrusted data.

## Configuration

| Variable | Purpose |
|---|---|
| `GITHUB_OAUTH_CLIENT_ID`, `GITHUB_OAUTH_CLIENT_SECRET` | GitHub OAuth App for admin sign-in |
| `FLAKEPRINT_ADMINS` | GitHub logins allowed into `/admin`, comma separated |
| `FLAKEPRINT_SESSION_SECRET` | Signs the sign-in cookie (Render generates it) |
| `FLAKEPRINT_PUBLIC_URL` | Public base URL for the OAuth callback (defaults to Render's `RENDER_EXTERNAL_URL`) |
| `GITHUB_TOKEN` | Reads `flakeprint-data` (contents: read) and dispatches stress runs (actions: write) |
| `GITHUB_WEBHOOK_SECRET` | Enables `POST /webhooks/github` (events: `workflow_run`, `push`) |
| `GEMINI_API_KEY` | AI explanations (optional; without it they say "AI is down"). Google AI Studio → Get API key |
| `FLAKEPRINT_AI_MODEL` | Gemini model ID (default `gemini-3.8-flash`) |
| `LOCAL_LLM_URL`, `LOCAL_LLM_KEY`, `LOCAL_LLM_MODEL` | Self-hosted model (Ollama `/api/chat`) tried before Gemini. Run `scripts/local-llm-proxy.mjs` in front of Ollama and expose it with a tunnel; `LOCAL_LLM_KEY` is the proxy's bearer key, `LOCAL_LLM_MODEL` defaults to `minicpm5-1b` |
| `JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN`, `JIRA_PROJECT_KEY` | Jira tickets (optional) |
| `LINEAR_API_KEY`, `LINEAR_TEAM_ID` | Linear tickets (optional) |
| `FLAKEPRINT_DB` | SQLite path (default `/data/flakeprint.db`) |
| `FLAKEPRINT_RETENTION_DAYS` | Retention for mirrored history and logs (default 180) |
| `FLAKEPRINT_STRESS_WORKFLOW`, `FLAKEPRINT_STRESS_REPO` | Workflow file and repository used for stress runs |

GitHub remains the source of truth for history; the SQLite file is a cache that a sync rebuilds, so
the free Render plan (no persistent disk) works.

## Getting each secret

**Admin sign-in (`GITHUB_OAUTH_CLIENT_ID`, `GITHUB_OAUTH_CLIENT_SECRET`)**: GitHub → Settings → Developer settings → **OAuth Apps** → New OAuth App:
- Application name: `Flakeprint backend`. Homepage URL: `https://<service>.onrender.com`.
- Authorization callback URL: `https://<service>.onrender.com/auth/github/callback`.
- Register, copy the **Client ID**, then **Generate a new client secret** and copy it. Paste both into Render only.

No database is needed for sign-ins: GitHub holds the accounts, and the backend keeps only a signed cookie in the browser. Put your GitHub login in `FLAKEPRINT_ADMINS`. `FLAKEPRINT_SESSION_SECRET` is generated by the blueprint; changing it signs everyone out.

**`GITHUB_TOKEN`**: lets the backend read `flakeprint-data` and start stress runs. Create it at GitHub → Settings → Developer settings → Personal access tokens → **Fine-grained tokens** → Generate:
- Repository access: only the repositories you want analysed (for example `flakeprint` and `flakeprint-demo`).
- Permissions: **Contents: Read-only**, **Actions: Read and write** (write is needed only to dispatch stress runs), and Metadata: Read-only (added automatically).
- Set an expiry date, and paste the token only into Render.

**`GITHUB_WEBHOOK_SECRET`**: a random string you make up (`openssl rand -hex 32`). Put the same value in Render and in each repository's webhook (Settings → Webhooks → Add webhook): payload URL `https://<service>.onrender.com/webhooks/github`, content type `application/json`, events *Workflow runs* and *Pushes*. GitHub signs each delivery with it, and the backend rejects anything without a valid signature.

**`GEMINI_API_KEY`** (optional): Google AI Studio (aistudio.google.com) → **Get API key** → Create API key. A Google AI Pro subscription does not include API usage: the key runs on the free tier (rate-limited) unless you link Cloud Billing, and Pro plans include monthly Google Cloud credits that you can claim in AI Studio for API use.

## Deploy on Render

1. Render Dashboard → **Blueprints** → **New Blueprint Instance** → this repository. It reads `render.yaml`
   (root) and builds `backend/Dockerfile`.
2. Fill in the secret variables Render asks for.
3. Optional: add a GitHub webhook on your repositories → `https://<service>.onrender.com/webhooks/github`,
   content type `application/json`, the same secret, events *Workflow runs* and *Pushes*.
4. Point the dashboard at it: `FLAKEPRINT_BACKEND_URL=https://<service>.onrender.com` (no key needed).
5. Open `https://<service>.onrender.com/admin` → **Sign in with GitHub**.

## Self-hosting

```bash
docker build -f backend/Dockerfile -t flakeprint-backend .
docker run -p 8080:8080 -v flakeprint:/data -e GITHUB_TOKEN=... -e FLAKEPRINT_SESSION_SECRET=$(openssl rand -hex 32) flakeprint-backend
```

## Examples

```bash
curl -s -X POST $URL/api/v1/analyze -H 'content-type: application/json' \
  -d "{\"repo\":\"acme/shop\",\"reports\":[{\"name\":\"junit.xml\",\"content\":$(jq -Rs . < reports/junit.xml)}]}"
# a failed attempt and its re-run of one commit: add "attempt" so a FAIL→PASS is a same-commit flip
curl -s -X POST $URL/api/v1/analyze -H 'content-type: application/json' \
  -d "{\"sha\":\"$(git rev-parse HEAD)\",\"reports\":[{\"name\":\"a1.xml\",\"attempt\":1,\"content\":$(jq -Rs . < a1.xml)},{\"name\":\"a2.xml\",\"attempt\":2,\"content\":$(jq -Rs . < a2.xml)}]}"
curl -s -X POST $URL/api/v1/repos/acme/shop/stress -d '{"runs":5}'      # command comes from the repo's stress workflow
curl -s -X POST $URL/api/v1/repos/acme/shop/tests/<idHash>/explain      # "aiStatus": "up" or "down"
curl -s -X POST "$URL/api/v1/repos/acme/shop/tests/<idHash>/explain?wait=40"  # at most 40 s; "pending" = facts now, hypotheses cached shortly
```

Development: `pnpm --filter @flakeprint/backend test` (in-process server with mocked GitHub, Gemini, Jira and Linear).
