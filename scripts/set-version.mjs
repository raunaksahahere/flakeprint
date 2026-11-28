// Usage: node scripts/set-version.mjs 0.2.0 — sets every package.json version and the detector version.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
const v = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(v ?? '')) throw new Error('usage: set-version.mjs X.Y.Z');
for (const p of ['package.json', 'packages/core/package.json', 'packages/action/package.json', 'packages/cli/package.json', 'apps/web/package.json', 'backend/package.json']) {
  if (!existsSync(p)) continue;
  const j = JSON.parse(readFileSync(p, 'utf8'));
  j.version = v;
  writeFileSync(p, JSON.stringify(j, null, 2) + '\n');
}
const rec = 'packages/core/src/record.ts';
writeFileSync(rec, readFileSync(rec, 'utf8').replace(/flakeprint-detector\/\d+\.\d+\.\d+/, `flakeprint-detector/${v}`));
console.log(`version ${v}`);
