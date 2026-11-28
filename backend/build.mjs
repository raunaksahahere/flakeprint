import { build } from 'esbuild';

await build({
  entryPoints: ['src/server.ts'],
  outfile: 'dist/server.mjs',
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  legalComments: 'eof',
  banner: { js: "import { createRequire as __fpReq } from 'node:module';\nconst require = __fpReq(import.meta.url);" },
  logLevel: 'info',
});
