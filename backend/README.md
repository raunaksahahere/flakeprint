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
| Optional AI explanation of a test's evidence (Claude Opus 5.5) — facts and AI hypotheses kept separate | `POST …/tests/{idHash}/explain`, `POST /api/v1/explain` |
| Create a Jira or Linear issue for a flaky test | `POST …/tests/{idHash}/ticket` `{ "provider": "jira" \| "linear" }` |
| Audit log of every write and AI call; retention | `GET /api/v1/audit`, `POST /api/v1/admin/prune` |
| Status page and health | `GET /`, `GET /healthz` |

Why not run the test containers on Render itself? A Render service is one container and cannot start
other containers. The backend therefore *orchestrates*: it dispatches the stress matrix to GitHub
Actions runners (real OS diversity), and `flakeprint stress` covers local Docker runs.

## Security

- API keys with roles `viewer < analyst < maintainer < admin`, optionally scoped to repositories
  (`acme/*`). Only SHA-256 hashes are configured: `FLAKEPRINT_API_KEYS="dash:viewer:<sha256>,ci:maintainer:<sha256>:acme/*"`.
  Make a key: `key=$(openssl rand -hex 24); printf %s "$key" | sha256sum`.
- GitHub webhooks are verified with `X-Hub-Signature-256` (constant time) and are idempotent per
  `X-GitHub-Delivery`.
- Every mutating call and every AI request is written to the audit log with the key name and role.
- AI explanations send only the recorded facts (redacted messages, outcomes, durations, environment
  labels), never source code or tokens. The model is told to give hypotheses, not a diagnosis, and its
  output is shown separately from the observed facts. Results are cached per evidence hash.
- The status page shows counts and job states only. Set `FLAKEPRINT_PUBLIC_STATUS=false` to hide it.

## Configuration

| Variable | Purpose |
|---|---|
| `FLAKEPRINT_API_KEYS` | Hashed API keys with roles and scopes (required for the API) |
| `GITHUB_TOKEN` | Reads `flakeprint-data` (contents: read) and dispatches stress runs (actions: write) |
| `GITHUB_WEBHOOK_SECRET` | Enables `POST /webhooks/github` (events: `workflow_run`, `push`) |
| `ANTHROPIC_API_KEY` | Enables AI explanations (optional) |
| `JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN`, `JIRA_PROJECT_KEY` | Jira tickets (optional) |
| `LINEAR_API_KEY`, `LINEAR_TEAM_ID` | Linear tickets (optional) |
| `FLAKEPRINT_DB` | SQLite path (default `/data/flakeprint.db`) |
| `FLAKEPRINT_RETENTION_DAYS` | Retention for mirrored history and logs (default 180) |
| `FLAKEPRINT_STRESS_WORKFLOW`, `FLAKEPRINT_STRESS_REPO` | Workflow file and repository used for stress runs |

GitHub remains the source of truth for history; the SQLite file is a cache that a sync rebuilds, so
the free Render plan (no persistent disk) works.

## Deploy on Render

1. Render Dashboard → **Blueprints** → **New Blueprint Instance** → this repository. It reads `render.yaml`
   (root) and builds `backend/Dockerfile`.
2. Fill in the secret variables Render asks for.
3. Optional: add a GitHub webhook on your repositories → `https://<service>.onrender.com/webhooks/github`,
   content type `application/json`, the same secret, events *Workflow runs* and *Pushes*.
4. Point the dashboard at it: `FLAKEPRINT_BACKEND_URL=https://<service>.onrender.com` and
   `FLAKEPRINT_BACKEND_KEY=<an analyst key>`.

## Self-hosting

```bash
docker build -f backend/Dockerfile -t flakeprint-backend .
docker run -p 8080:8080 -v flakeprint:/data -e FLAKEPRINT_API_KEYS=... -e GITHUB_TOKEN=... flakeprint-backend
```

## Examples

```bash
curl -s -X POST $URL/api/v1/analyze -H "authorization: Bearer $KEY" -H 'content-type: application/json' \
  -d "{\"repo\":\"acme/shop\",\"reports\":[{\"name\":\"junit.xml\",\"content\":$(jq -Rs . < reports/junit.xml)}]}"
curl -s -X POST $URL/api/v1/repos/acme/shop/stress -H "authorization: Bearer $KEY" \
  -d '{"command":"npm ci && npm test","results":"reports/*.xml","runs":5}'
```

Development: `pnpm --filter @flakeprint/backend test` (in-process server with mocked GitHub, Claude, Jira and Linear).
