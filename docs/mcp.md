# Flakeprint for AI assistants (MCP)

Flakeprint is an [MCP](https://modelcontextprotocol.io) server. An AI assistant (Claude, Cursor,
VS Code Copilot, ChatGPT or any MCP client) can call it directly to analyse test reports, explain a
flaky test, write a reliability report, or run the Flakeprint process (stress runs, retries, tickets).

There are two ways to connect. Both use the same tool definitions (`packages/mcp`).

| | Hosted (`/mcp` on the backend) | Local (`flakeprint mcp`) |
|---|---|---|
| Transport | Streamable HTTP, stateless JSON | stdio |
| Works on | History mirrored from GitHub `flakeprint-data` branches | Your project folder: its reports, `.flakeprint/history`, the data branch, your test command |
| Setup | Paste a URL | The CLI from the GitHub release, or the `.mcpb` bundle |
| Can run tests | On GitHub Actions (stress workflow) | On your machine (`run_tests`) and, with `--backend`, on GitHub Actions |

## Connect to the hosted server

The URL is `https://<your-service>.onrender.com/mcp` (the backend from `render.yaml`). It is public
like the REST API: no key, the same hourly rate limits, and every write in the audit log as actor `mcp`.
Admin actions are never available over MCP.

- **Claude Code:** `claude mcp add --transport http flakeprint https://<your-service>.onrender.com/mcp`
- **Claude (web, desktop):** Settings → Connectors → *Add custom connector* → the URL.
- **Cursor** (`~/.cursor/mcp.json`) / **VS Code** (`.vscode/mcp.json`, the key is `servers`):
  ```json
  { "mcpServers": { "flakeprint": { "url": "https://<your-service>.onrender.com/mcp" } } }
  ```
- **ChatGPT:** Settings → Connectors → developer mode → *Create* → the URL.
- **MCP Inspector:** `npx @modelcontextprotocol/inspector`, transport *Streamable HTTP*, the URL.

## Run it locally

Download `flakeprint.mjs` from the [latest release](https://github.com/raunaksahahere/flakeprint/releases/latest)
(Node 22 or later). Then:

```bash
# Claude Code, from your project folder
claude mcp add flakeprint -- node /path/to/flakeprint.mjs mcp
# with the hosted tools too
claude mcp add flakeprint -e FLAKEPRINT_BACKEND_URL=https://<your-service>.onrender.com -- node /path/to/flakeprint.mjs mcp
```

Claude Desktop, Cursor or VS Code:

```json
{
  "mcpServers": {
    "flakeprint": {
      "command": "node",
      "args": ["/path/to/flakeprint.mjs", "mcp", "--cwd", "/path/to/your/project"],
      "env": { "FLAKEPRINT_BACKEND_URL": "https://<your-service>.onrender.com" }
    }
  }
}
```

Or install **`flakeprint-mcp.mcpb`** from the release: open it in Claude Desktop, choose the project
folder, and optionally set a backend URL and a GitHub token.

Options: `--cwd DIR` (default: the current directory), `--backend URL` (or `FLAKEPRINT_BACKEND_URL`),
`--no-run` (or `FLAKEPRINT_MCP_NO_RUN=true`) to remove `run_tests`. For the `data-branch` history,
set `FLAKEPRINT_TOKEN` or `GITHUB_TOKEN` (contents: read).

## Tools

Hosted (also in `flakeprint mcp` with a backend URL):

| Tool | What it does |
|---|---|
| `list_repos` | Repositories whose history the backend has mirrored |
| `analyze_reports` | Run the detector on report text you pass (JUnit XML, CTRF, go test -json, TRX, NUnit, xUnit, TestNG, Cucumber, Robot, Mocha). Give each report its `attempt` (1, 2, …) to compare a failed run with its re-run: a FAIL→PASS on the same commit is *confirmed flaky* |
| `repo_overview` | Tracked / flaky / broken / recovered / critical counts, CI minutes lost, flake risk, flake debt |
| `list_tests` | Per-test flake rate with 90% interval, runs, failures, CI time lost; filter by health |
| `get_test` | One test: statistics, reviewer advice with reasons and links, run timeline |
| `explain_test` | Observed facts, then (if Gemini is configured) AI hypotheses and investigation steps in a separate section. Without AI the facts are still complete and the calling model is told to label its own reasoning as hypotheses. Gemini can take over a minute: the tool returns within about 40 s with the facts and `aiStatus: "pending"`, generation continues on the backend, and calling it again a minute later returns the cached hypotheses |
| `repo_report` | A written reliability report (Markdown or JSON) built only from recorded evidence |
| `repo_analytics` | Day/week/month series; branch, OS and settings comparisons |
| `org_overview` | Totals across an owner's or organization's repositories |
| `sync_repo` | Mirror a repository's `flakeprint-data` branch (returns a job) |
| `start_stress_run` | Run the repository's tests across Linux/Windows/macOS on GitHub Actions (public: `runs` and `ref` only) |
| `get_job` | Status of a sync or stress job, with the GitHub run link |
| `create_ticket` | Open a Jira or Linear issue for a test (deduplicated) |

Local only (`flakeprint mcp`):

| Tool | What it does |
|---|---|
| `analyze_local_reports` | Classify the project's reports against local history, the data branch, or none |
| `local_report` | Reliability report from local history as Markdown, JSON or a PDF file |
| `run_tests` | `stress`: run the command N times per environment (env vars, Docker images, CPU limits). `retry`: run once, re-run only allowed failures, keep the original failures as evidence |
| `doctor` | Check the local setup |
| `setup_workflow` | The GitHub Actions step to add |
| `propose_quarantine` | Quarantine entries that qualify, for review |

Tests are named by `test`: an `idHash`, or part of the test name or ID. An ambiguous name returns
the candidates. Prompts: `flaky_test_report(repo)` and `explain_flaky_test(repo, test)`.

Example requests to an assistant:
- "Write a flaky-test report for acme/shop."
- "Why is `payment webhook arrives before timeout` flaky in raunaksahahere/flakeprint-demo?"
- "Stress-test this project with TZ=UTC and TZ=Asia/Kolkata, 5 runs each, using `npm test`."

## Safety

- Results keep recorded facts and AI hypotheses apart, and say "not a diagnosis".
- Tool annotations mark read-only tools. `start_stress_run`, `create_ticket` and `run_tests` are marked
  as actions, and the server instructions say to call them only when the user asks. MCP clients ask
  you to approve tool calls.
- `run_tests` executes a shell command on your machine, in the project folder. Use `--no-run` to turn it off.
- The hosted server ignores cookies, so MCP calls are never admin calls. Its rate limits are those
  of the REST API (see backend/README.md).
- Test names and error messages come from CI and are treated as untrusted data.

## MCP Registry

Each release attaches `flakeprint-mcp.mcpb`, its SHA-256, and a `server.json` for the
[MCP Registry](https://registry.modelcontextprotocol.io) under the name `io.github.raunaksahahere/flakeprint`.
To include the hosted URL, set the repository variable `FLAKEPRINT_MCP_URL`
(`https://<your-service>.onrender.com/mcp`) before tagging, or regenerate the file:
`node scripts/mcp-server-json.mjs --url https://…/mcp --sha <sha256>`. Then, as the repository owner:

```bash
gh release download vX.Y.Z -p server.json
mcp-publisher login github      # device flow in the browser
mcp-publisher publish
```
