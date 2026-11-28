# Configuration (`.flakeprint.yml`)

Optional. Put it at the repository root. Every setting has a default; Action inputs override the file when they are set. Unknown keys are reported as errors by `flakeprint doctor`.

| Setting | Default | Meaning |
|---|---|---|
| `thresholds.brokenMinRuns` | `2` | Consecutive failing executions (same settings) before a test is called broken. |
| `thresholds.recoveryRuns` | `5` | Consecutive passes after a failure before a test counts as healthy again. |
| `thresholds.minRunsForScore` | `5` | Executions on commits where the test also passed before a flake rate is shown. |
| `thresholds.credibleLevel` | `0.9` | Width of the flake-rate credible interval (0.9 = 90%). |
| `thresholds.simhashThreshold` | `6` | Max SimHash distance for two error fingerprints to count as near-duplicates. |
| `evidence.quarantineMinFlipCommits` | `2` | Commits with a same-commit fail→pass before a test may be proposed for quarantine (never less than 2). |
| `evidence.quarantineMinRateLower` | `0` | Minimum flake-rate lower bound before proposing quarantine. |
| `evidence.recoveryVerifiedRuns` | `10` | Passes since the last failure before an issue is closed as recovered. |
| `retries.enabled` | `false` | Smart retry in `flakeprint retry` (off by default; teams opt in). |
| `retries.maxRetriesPerTest` | `2` | Re-runs per failed test. |
| `retries.budget` | `20` | Total test re-runs per job. |
| `retries.maxFailedTests` | `10` | More failures than this are treated as a real breakage and not retried. |
| `retries.backoffMs` | `1000` | Wait before the first retry round; doubles each round. |
| `retries.skipKinds` | `[]` | Failure kinds never retried: timeout, network, assertion, resource, crash, unknown. |
| `retries.skipDeterministic` | `true` | Skip tests that failed the last runs with the same fingerprint and never passed on retry. |
| `quarantine.file` | `".flakeprint/quarantine.yml"` | Quarantine file path. |
| `quarantine.mode` | `"auto"` | auto (use the file), off, report or enforce. |
| `quarantine.days` | `14` | Lifetime of proposed quarantine entries. |
| `notifications.events` | `["new-flake","newly-broken","escalation","quarantine-expiry"]` | Events that notify: new-flake, newly-broken, recovery, escalation, quarantine-expiry, assignment. |
| `notifications.minSeverity` | `"info"` | info, warning or critical. |
| `notifications.maxPerRun` | `5` | More events than this in one run are sent as one summary. |
| `privacy.redactPatterns` | `[]` | Extra regular expressions to redact from error text before storage (secrets are always redacted). |
| `privacy.storeMessages` | `true` | Store (redacted) failure messages and stack excerpts. false keeps only fingerprints. |
| `privacy.maxMessageChars` | `2000` | Truncate stored messages to this length. |
| `logs.uploadFullLogs` | `"never"` | Full job logs are never uploaded; Flakeprint links to them on GitHub. |
| `cost.perMinuteUsd` | `0.008` | CI price per minute for cost estimates (GitHub-hosted Linux 2-core list price by default). |

Example:

```yaml
thresholds:
  brokenMinRuns: 3
retries:
  enabled: true
  maxRetriesPerTest: 2
privacy:
  redactPatterns: ["customer-[0-9]+"]
```
