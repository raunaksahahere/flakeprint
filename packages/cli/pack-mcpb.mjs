// Packs dist/flakeprint-mcp.mcpb (an MCP Bundle: manifest.json + the bundled CLI) for Claude Desktop
// and other MCPB clients, and for the MCP Registry (mcpb packages are GitHub release assets).
// Usage: node pack-mcpb.mjs   (run `node build.mjs` first)
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const here = import.meta.dirname;
const version = JSON.parse(readFileSync(join(here, '../../package.json'), 'utf8')).version;
const manifest = JSON.parse(readFileSync(join(here, 'mcpb/manifest.json'), 'utf8'));
manifest.version = version;
const dir = mkdtempSync(join(tmpdir(), 'fp-mcpb-'));
try {
  mkdirSync(join(dir, 'server'));
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  copyFileSync(join(here, 'dist/flakeprint.mjs'), join(dir, 'server/flakeprint.mjs'));
  copyFileSync(join(here, '../../LICENSE'), join(dir, 'LICENSE'));
  // Fixed timestamps so the same sources give the same bytes (and the same SHA-256).
  const t = new Date('2026-01-01T00:00:00Z');
  for (const f of ['manifest.json', 'server/flakeprint.mjs', 'LICENSE', 'server', '.']) utimesSync(join(dir, f), t, t);
  const out = resolve(here, 'dist/flakeprint-mcp.mcpb');
  rmSync(out, { force: true });
  execFileSync('zip', ['-X', '-q', '-r', out, 'manifest.json', 'server', 'LICENSE'], { cwd: dir, env: { ...process.env, TZ: 'UTC' } });
  const sha = createHash('sha256').update(readFileSync(out)).digest('hex');
  writeFileSync(`${out}.sha256`, `${sha}  flakeprint-mcp.mcpb\n`);
  console.log(`${out}\nsha256 ${sha}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
