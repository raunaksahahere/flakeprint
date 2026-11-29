// Generates apps/web/src/features/inputs/actionInputs.ts from action.yml (the dashboard's
// "Action Inputs" page). Run: node scripts/action-inputs.mjs  — a unit test checks it is current.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../packages/core/package.json', import.meta.url));
const { parse } = require('yaml');
const root = fileURLToPath(new URL('..', import.meta.url));
const action = parse(readFileSync(`${root}/action.yml`, 'utf8'));

export function actionInputs(a = action) {
  return Object.entries(a.inputs ?? {}).map(([name, v]) => ({ name, defaultVal: String(v.default ?? '').trim(), purpose: String(v.description ?? '').trim() }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const rows = actionInputs();
  const out = `// Generated from action.yml by scripts/action-inputs.mjs. Do not edit by hand.\n\nexport interface ActionInputSpec {\n  name: string;\n  defaultVal: string;\n  purpose: string;\n}\n\nexport const ACTION_INPUTS: ActionInputSpec[] = ${JSON.stringify(rows, null, 2)};\n`;
  writeFileSync(`${root}/apps/web/src/features/inputs/actionInputs.ts`, out);
  console.log(`${rows.length} inputs`);
}
