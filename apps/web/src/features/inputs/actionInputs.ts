// Generated from action.yml by scripts/action-inputs.mjs. Do not edit by hand.

export interface ActionInputSpec {
  name: string;
  defaultVal: string;
  purpose: string;
}

export const ACTION_INPUTS: ActionInputSpec[] = [
  {
    "name": "results",
    "defaultVal": "**/junit*.xml\n**/TEST-*.xml",
    "purpose": "Glob(s) of test reports, one per line. JUnit XML, CTRF JSON, go test -json, TRX, NUnit, xUnit.net, TestNG, Cucumber JSON, Robot Framework output.xml and Mocha JSON are detected automatically."
  },
  {
    "name": "format",
    "defaultVal": "auto",
    "purpose": "auto (default) or force one of junit, ctrf, go-json, trx, nunit, xunit, testng, cucumber, robot, mocha-json."
  },
  {
    "name": "mode",
    "defaultVal": "both",
    "purpose": "record | analyze | both | compact | quarantine-propose | digest. `digest` (weekly) posts a digest issue, closes issues of verifiably recovered tests, labels overdue ones and updates `badge.json`. `compact` rolls finished months into snapshots and applies retention/deletion. `quarantine-propose` opens a PR adding repeat-flaky tests to the quarantine file."
  },
  {
    "name": "test-outcome",
    "defaultVal": "",
    "purpose": "Pass `steps.<test-step-id>.outcome`. Recorded with the attempt; when `failure`, this step fails too so the real test result is kept (even under continue-on-error)."
  },
  {
    "name": "matrix",
    "defaultVal": "",
    "purpose": "Pass `toJSON(matrix)` so matrix legs are compared only with themselves."
  },
  {
    "name": "settings",
    "defaultVal": "",
    "purpose": "Extra free-form test settings that must match for two executions to be compared (e.g. \"suite=unit node=24\")."
  },
  {
    "name": "token",
    "defaultVal": "${{ github.token }}",
    "purpose": "Token used to read/write the data branch (contents write) and resolve job links (actions read)."
  },
  {
    "name": "data-branch",
    "defaultVal": "flakeprint-data",
    "purpose": "Branch that stores history."
  },
  {
    "name": "dry-run",
    "defaultVal": "false",
    "purpose": "Analyse without writing history."
  },
  {
    "name": "fail-on-test-failure",
    "defaultVal": "true",
    "purpose": "Fail this step when test-outcome is failure."
  },
  {
    "name": "fail-on-error",
    "defaultVal": "false",
    "purpose": "Fail the step if Flakeprint itself cannot record (default is to warn and leave the job result unchanged)."
  },
  {
    "name": "history-limit",
    "defaultVal": "200",
    "purpose": "Most recent shards from other commits to load for context (new failure vs broken vs recovering)."
  },
  {
    "name": "broken-min-runs",
    "defaultVal": "2",
    "purpose": "Consecutive failing executions needed to call a test broken."
  },
  {
    "name": "recovery-runs",
    "defaultVal": "5",
    "purpose": "Consecutive passes needed after a failure before a test is healthy again."
  },
  {
    "name": "max-push-attempts",
    "defaultVal": "6",
    "purpose": "Push retries on concurrent-write races."
  },
  {
    "name": "report-path",
    "defaultVal": "",
    "purpose": "Where to write the JSON report (default $RUNNER_TEMP/flakeprint-report.json)."
  },
  {
    "name": "pr-comment",
    "defaultVal": "auto",
    "purpose": "auto | always | off. One sticky comment per pull request, edited in place. `auto` creates it only when there are findings (and keeps updating it once it exists). Needs `pull-requests: write`."
  },
  {
    "name": "status-check",
    "defaultVal": "off",
    "purpose": "off | warn | block. Posts a `flakeprint` commit status. `block` fails it only on regressions (new or consistent failures), never on flaky tests, and never when Flakeprint itself could not analyse. Needs `statuses: write`."
  },
  {
    "name": "comment-preview",
    "defaultVal": "",
    "purpose": "Write the PR comment Markdown to this path (works on any event, including dry-run)."
  },
  {
    "name": "partial-clone",
    "defaultVal": "false",
    "purpose": "Fetch the data branch without blobs and read only the shards needed (for large histories)."
  },
  {
    "name": "follow-renames",
    "defaultVal": "true",
    "purpose": "Let history follow tests that were renamed or moved (heuristic; affects only context from older commits)."
  },
  {
    "name": "retention-days",
    "defaultVal": "",
    "purpose": "compact mode: delete months that ended more than this many days ago (empty = keep everything)."
  },
  {
    "name": "compact-grace-days",
    "defaultVal": "3",
    "purpose": "compact mode: only compact months that ended at least this many days ago."
  },
  {
    "name": "delete-tests",
    "defaultVal": "",
    "purpose": "compact mode: test IDs to delete from all history (comma or newline separated, `*` wildcards)."
  },
  {
    "name": "delete-runs",
    "defaultVal": "",
    "purpose": "compact mode: workflow run IDs to delete from history."
  },
  {
    "name": "delete-shas",
    "defaultVal": "",
    "purpose": "compact mode: commit SHAs to delete from history."
  },
  {
    "name": "squash-history",
    "defaultVal": "false",
    "purpose": "compact mode: after deleting, replace the data branch with one commit so deleted data is gone from branch history too (force-with-lease)."
  },
  {
    "name": "quarantine",
    "defaultVal": "auto",
    "purpose": "auto | off | report | enforce. `auto` uses the mode in the quarantine file (per branch). Under `enforce`, a failed test step passes only when every failure is quarantined with the expected fingerprint."
  },
  {
    "name": "quarantine-file",
    "defaultVal": ".flakeprint/quarantine.yml",
    "purpose": "Quarantine file in the workspace."
  },
  {
    "name": "quarantine-min-flips",
    "defaultVal": "2",
    "purpose": "quarantine-propose: commits with a same-commit fail→pass needed before a test is proposed (minimum 2)."
  },
  {
    "name": "quarantine-days",
    "defaultVal": "14",
    "purpose": "quarantine-propose: how long proposed entries last."
  },
  {
    "name": "evidence-capsules",
    "defaultVal": "true",
    "purpose": "Write an immutable evidence capsule (capsules/<test>/<sha>-<id>.json) on the data branch for each confirmed detection."
  },
  {
    "name": "issues",
    "defaultVal": "false",
    "purpose": "One GitHub issue per confirmed flaky test, updated with new evidence and reopened if it flakes again. Needs `issues: write`."
  },
  {
    "name": "issue-labels",
    "defaultVal": "",
    "purpose": "Extra labels for flaky-test issues (comma separated)."
  },
  {
    "name": "assign-owners",
    "defaultVal": "false",
    "purpose": "Assign individual CODEOWNERS owners to new flaky-test issues."
  },
  {
    "name": "project-url",
    "defaultVal": "",
    "purpose": "Add new flaky-test issues to this GitHub Project (v2), e.g. https://github.com/orgs/acme/projects/3. The token needs project access."
  },
  {
    "name": "sla-days",
    "defaultVal": "14",
    "purpose": "digest: days before an open flaky-test issue is labelled overdue and escalated."
  },
  {
    "name": "notify",
    "defaultVal": "",
    "purpose": "Webhooks, one per line: slack=https://…, teams=https://…, discord=https://…, generic=https://… (pass from a secret). Email: point a generic webhook at your mail relay."
  },
  {
    "name": "notify-events",
    "defaultVal": "",
    "purpose": "Comma-separated events: new-flake, newly-broken, recovery, escalation, quarantine-expiry, assignment (default: new-flake, newly-broken, escalation, quarantine-expiry)."
  },
  {
    "name": "notify-min-severity",
    "defaultVal": "info",
    "purpose": "info | warning | critical"
  },
  {
    "name": "notify-max-per-run",
    "defaultVal": "5",
    "purpose": "More events than this in one run are sent as a single summary."
  }
];
