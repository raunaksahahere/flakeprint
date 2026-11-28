// Writes server.json for the official MCP Registry (registry.modelcontextprotocol.io).
//   node scripts/mcp-server-json.mjs [--url https://<service>.onrender.com/mcp] [--sha <sha256 of flakeprint-mcp.mcpb>] [--out server.json]
// The release workflow runs this and attaches server.json to the GitHub release; then publish with
//   mcp-publisher login github && mcp-publisher publish
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { url: { type: 'string' }, sha: { type: 'string' }, out: { type: 'string' } } });
const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const url = values.url || process.env.FLAKEPRINT_MCP_URL || '';
const sha = values.sha || '';
if (url && !/^https:\/\/[^\s]+\/mcp$/.test(url)) throw new Error(`--url must be https://…/mcp, got ${url}`);
if (sha && !/^[a-f0-9]{64}$/.test(sha)) throw new Error('--sha must be 64 lowercase hex characters');
if (!url && !sha) throw new Error('need --url (hosted /mcp) and/or --sha (mcpb package)');
const server = {
  $schema: 'https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json',
  name: 'io.github.raunaksahahere/flakeprint',
  title: 'Flakeprint',
  description: 'Flaky-test evidence for AI: analyze CI reports, explain flaky tests, reports, stress runs',
  version,
  websiteUrl: 'https://github.com/raunaksahahere/flakeprint/blob/main/docs/mcp.md',
  repository: { url: 'https://github.com/raunaksahahere/flakeprint', source: 'github' },
  ...(url ? { remotes: [{ type: 'streamable-http', url }] } : {}),
  ...(sha
    ? {
        packages: [
          {
            registryType: 'mcpb',
            identifier: `https://github.com/raunaksahahere/flakeprint/releases/download/v${version}/flakeprint-mcp.mcpb`,
            version,
            fileSha256: sha,
            transport: { type: 'stdio' },
          },
        ],
      }
    : {}),
};
if (server.description.length > 100) throw new Error('description is over 100 characters');
writeFileSync(values.out ?? 'server.json', JSON.stringify(server, null, 2) + '\n');
console.log(`wrote ${values.out ?? 'server.json'} (${url ? 'remote' : ''}${url && sha ? ' + ' : ''}${sha ? 'mcpb' : ''})`);
