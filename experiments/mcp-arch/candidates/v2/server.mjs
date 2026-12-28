#!/usr/bin/env node
// Candidate A (v2): this repo's current MCP server, unmodified, over stdio.
//
// Same as src/index.ts except for two experiment-only differences, both outside src/:
//   1. The Vapi client gets `baseUrl: VAPI_BASE_URL` (src/client.ts passes options through to the
//      SDK; src/index.ts passes none, so the stock entrypoint always targets api.vapi.ai).
//   2. Outbound network is limited to loopback. v2's docs and skills tools call docs.vapi.ai and
//      GitHub; in the experiment those calls go to the harness's offline knowledge mirror when
//      KNOWLEDGE_MIRROR_URL is set, and otherwise fail with an explicit error instead of reaching
//      the internet (set V2_ALLOW_DOCS_NETWORK=1 to allow them). The tools stay listed.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

function die(message) {
  process.stderr.write(`v2 candidate: ${message}\n`);
  process.exit(2);
}

const baseUrl = process.env.VAPI_BASE_URL;
const token = process.env.VAPI_TOKEN;
if (!baseUrl) die('VAPI_BASE_URL is required; refusing to fall back to the production API.');
let parsed;
try {
  parsed = new URL(baseUrl);
} catch {
  die(`VAPI_BASE_URL is not a URL: ${baseUrl}`);
}
if (parsed.protocol !== 'http:' || !LOOPBACK.has(parsed.hostname)) die(`VAPI_BASE_URL must be a loopback http URL, got ${parsed.origin}`);
if (!token) die('VAPI_TOKEN is required.');

// With KNOWLEDGE_MIRROR_URL set (the harness's offline knowledge mirror), requests to the public
// docs and skills hosts are rewritten to `${KNOWLEDGE_MIRROR_URL}/<host>/<path>`; every other
// non-loopback request is still refused, and V2_ALLOW_DOCS_NETWORK is ignored. Unset, behaviour is
// exactly as before.
const KNOWLEDGE_HOSTS = new Set(['docs.vapi.ai', 'api.github.com', 'raw.githubusercontent.com']);
let mirror;
if (process.env.KNOWLEDGE_MIRROR_URL) {
  try {
    mirror = new URL(process.env.KNOWLEDGE_MIRROR_URL);
  } catch {
    die(`KNOWLEDGE_MIRROR_URL is not a URL: ${process.env.KNOWLEDGE_MIRROR_URL}`);
  }
  if (mirror.protocol !== 'http:' || !LOOPBACK.has(mirror.hostname)) die(`KNOWLEDGE_MIRROR_URL must be a loopback http URL, got ${mirror.origin}`);
}

if (mirror || process.env.V2_ALLOW_DOCS_NETWORK !== '1') {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (mirror && url.protocol === 'https:' && KNOWLEDGE_HOSTS.has(url.hostname) && !url.port && !url.username && !url.password) {
      const target = `${mirror.origin}${mirror.pathname.replace(/\/+$/, '')}/${url.host}${url.pathname}${url.search}`;
      return realFetch(input instanceof Request ? new Request(target, input) : target, init);
    }
    if (!LOOPBACK.has(url.hostname)) throw new Error(`network access to ${url.host} is disabled in the MCP architecture experiment`);
    return realFetch(input, init);
  };
}

const dist = path.join(here, 'dist');
let mod;
try {
  mod = {
    ...(await import(path.join(dist, 'src/tools/index.js'))),
    ...(await import(path.join(dist, 'src/client.js'))),
    ...(await import('@modelcontextprotocol/sdk/server/mcp.js')),
    ...(await import('@modelcontextprotocol/sdk/server/stdio.js')),
  };
} catch (error) {
  die(`could not load the built server (run \`npm run build\` in candidates/v2): ${error instanceof Error ? error.message : error}`);
}
const { registerAllTools, createVapiClient, McpServer, StdioServerTransport } = mod;
const version = JSON.parse(readFileSync(path.join(dist, 'package.json'), 'utf8')).version;

const vapiClient = createVapiClient(token, { baseUrl: baseUrl.replace(/\/+$/, '') });
const server = new McpServer({ name: 'Vapi MCP', version });
registerAllTools(server, vapiClient, { callHealth: process.env.VAPI_MCP_CALL_HEALTH === 'true' });
await server.connect(new StdioServerTransport());

const shutdown = async () => {
  await server.close().catch(() => undefined);
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
// Exit when the client closes stdin, so each trial's server process ends with its session.
process.stdin.on('end', shutdown);
process.stdin.on('close', shutdown);
