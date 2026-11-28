import { build } from 'esbuild';
import { chmodSync } from 'node:fs';

await build({
  entryPoints: ['src/main.ts'],
  outfile: 'dist/flakeprint.mjs',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  legalComments: 'eof',
  banner: { js: "#!/usr/bin/env node\nimport { createRequire as __fpReq } from 'node:module';\nconst require = __fpReq(import.meta.url);" },
  logLevel: 'info',
});
chmodSync('dist/flakeprint.mjs', 0o755);
