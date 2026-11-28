import { useState } from 'react';
import { CheckIcon, CopyIcon } from './Icons';

export function QuickstartBuilder() {
  const [results, setResults] = useState('**/junit*.xml');
  const [mode, setMode] = useState<'both' | 'record' | 'analyze'>('both');
  const [dataBranch, setDataBranch] = useState('flakeprint-data');
  const [brokenMinRuns, setBrokenMinRuns] = useState('2');
  const [recoveryRuns, setRecoveryRuns] = useState('5');
  const [includeMatrix, setIncludeMatrix] = useState(true);
  const [copied, setCopied] = useState(false);

  const lines = [
    'permissions:',
    '  contents: write   # only used to push history to the flakeprint-data branch',
    '  actions: read     # optional: exact job links instead of run-attempt links',
    '',
    'steps:',
    '  - uses: actions/checkout@v7',
    '  - id: tests',
    '    run: npm test',
    '  - uses: raunaksahahere/flakeprint@v0',
    '    if: ${{ !cancelled() }}',
    '    with:',
    `      results: "${results || '**/junit*.xml'}"`,
    `      test-outcome: \${{ steps.tests.outcome }}`,
  ];

  if (mode !== 'both') lines.push(`      mode: ${mode}`);
  if (includeMatrix) lines.push('      matrix: ${{ toJSON(matrix) }}');
  if (dataBranch && dataBranch !== 'flakeprint-data') lines.push(`      data-branch: ${dataBranch}`);
  if (brokenMinRuns && brokenMinRuns !== '2') lines.push(`      broken-min-runs: ${brokenMinRuns}`);
  if (recoveryRuns && recoveryRuns !== '5') lines.push(`      recovery-runs: ${recoveryRuns}`);

  const yaml = lines.join('\n');

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(yaml);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="builder-grid">
      <div className="builder-controls">
        <div className="field-group">
          <label className="field-label" htmlFor="fp-results">
            JUnit XML glob (results)
          </label>
          <input
            id="fp-results"
            className="field-input"
            value={results}
            onChange={(e) => setResults(e.target.value)}
            placeholder="**/junit*.xml"
          />
        </div>

        <div className="field-row">
          <div className="field-group">
            <label className="field-label" htmlFor="fp-mode">
              Mode
            </label>
            <select
              id="fp-mode"
              className="field-select"
              value={mode}
              onChange={(e) => setMode(e.target.value as 'both' | 'record' | 'analyze')}
            >
              <option value="both">both</option>
              <option value="record">record</option>
              <option value="analyze">analyze</option>
            </select>
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="fp-branch">
              Data branch
            </label>
            <input
              id="fp-branch"
              className="field-input"
              value={dataBranch}
              onChange={(e) => setDataBranch(e.target.value)}
              placeholder="flakeprint-data"
            />
          </div>
        </div>

        <div className="field-row">
          <div className="field-group">
            <label className="field-label" htmlFor="fp-broken">
              broken-min-runs
            </label>
            <input
              id="fp-broken"
              type="number"
              min={1}
              className="field-input"
              value={brokenMinRuns}
              onChange={(e) => setBrokenMinRuns(e.target.value)}
            />
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="fp-recovery">
              recovery-runs
            </label>
            <input
              id="fp-recovery"
              type="number"
              min={1}
              className="field-input"
              value={recoveryRuns}
              onChange={(e) => setRecoveryRuns(e.target.value)}
            />
          </div>
        </div>

        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={includeMatrix}
            onChange={(e) => setIncludeMatrix(e.target.checked)}
          />
          <span>Include matrix: toJSON(matrix) so each matrix leg is compared only with itself</span>
        </label>
      </div>

      <div className="builder-output">
        <div className="output-bar">
          <span className="output-title">.github/workflows/ci.yml</span>
          <button type="button" className="copy-btn" onClick={handleCopy}>
            {copied ? <CheckIcon /> : <CopyIcon />}
            <span>{copied ? 'Copied' : 'Copy YAML'}</span>
          </button>
        </div>
        <pre className="yaml-pre">
          <code>{yaml}</code>
        </pre>
      </div>
    </div>
  );
}
