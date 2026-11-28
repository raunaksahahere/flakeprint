import { build } from 'esbuild';

await build({
  entryPoints: ['src/main.ts'],
  outfile: 'dist/index.js',
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  minify: false,
  sourcemap: false,
  legalComments: 'eof',
  // Some bundled CommonJS dependencies call require(); give them one in ESM.
  banner: { js: "import { createRequire as __flakeprintCreateRequire } from 'node:module';\nconst require = __flakeprintCreateRequire(import.meta.url);" },
  logLevel: 'info',
});
