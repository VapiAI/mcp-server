#!/usr/bin/env node
// Candidate v2-next: the v2 server with origin/main plus open PRs #71, #95 and #84 merged
// (source.json), unmodified, over stdio. Same contract and network policy as candidates/v2.
//
// Same as the merged tree's src/index.ts except for experiment-only differences, all outside src/:
//   1. The Vapi client gets `baseUrl: VAPI_BASE_URL` (src/index.ts passes none, so the stock
//      entrypoint always targets api.vapi.ai).
//   2. Outbound network is limited to loopback. The docs, skills and read_vapi paths call
//      docs.vapi.ai (MCP over Streamable HTTP), api.github.com and raw.githubusercontent.com.
//      - KNOWLEDGE_MIRROR_URL set (must be a loopback http URL): requests to those hosts are rewritten
//        to `${KNOWLEDGE_MIRROR_URL}/<host><path><query>`; every other non-loopback request fails.
//      - Unset: those requests fail with an explicit error, as in v2 (V2_ALLOW_DOCS_NETWORK=1 lets them
//        reach the internet, for manual runs only; it is ignored when a mirror is set).
//      The tools stay listed either way.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const KNOWLEDGE_HOSTS = new Set(['docs.vapi.ai', 'api.github.com', 'raw.githubusercontent.com']);

function die(message) {
  process.stderr.write(`v2-next candidate: ${message}\n`);
  process.exit(2);
}

function loopbackUrl(name, value) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    die(`${name} is not a URL: ${value}`);
  }
  if (parsed.protocol !== 'http:' || !LOOPBACK.has(parsed.hostname)) die(`${name} must be a loopback http URL, got ${parsed.origin}`);
  return parsed;
}

const baseUrl = process.env.VAPI_BASE_URL;
const token = process.env.VAPI_TOKEN;
if (!baseUrl) die('VAPI_BASE_URL is required; refusing to fall back to the production API.');
loopbackUrl('VAPI_BASE_URL', baseUrl);
if (!token) die('VAPI_TOKEN is required.');

const mirror = process.env.KNOWLEDGE_MIRROR_URL ? loopbackUrl('KNOWLEDGE_MIRROR_URL', process.env.KNOWLEDGE_MIRROR_URL) : undefined;
const mirrorBase = mirror ? mirror.href.replace(/\/+$/, '') : undefined;
const allowInternet = !mirror && process.env.V2_ALLOW_DOCS_NETWORK === '1';

if (!allowInternet) {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (LOOPBACK.has(url.hostname)) return realFetch(input, init);
    if (mirrorBase && url.protocol === 'https:' && KNOWLEDGE_HOSTS.has(url.hostname) && !url.port && !url.username && !url.password) {
      const target = new URL(`${mirrorBase}/${url.hostname}${url.pathname}${url.search}`);
      if (!LOOPBACK.has(target.hostname)) throw new Error('knowledge mirror rewrite left loopback');
      return realFetch(input instanceof Request ? new Request(target, input) : target, init);
    }
    throw new Error(`network access to ${url.host} is disabled in the MCP architecture experiment`);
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
  die(`could not load the built server (run \`node build.mjs\` in candidates/v2-next): ${error instanceof Error ? error.message : error}`);
}
const { registerAllTools, createVapiClient, McpServer, StdioServerTransport } = mod;
const version = JSON.parse(readFileSync(path.join(dist, 'package.json'), 'utf8')).version;

const vapiClient = createVapiClient(token, { baseUrl: baseUrl.replace(/\/+$/, '') });
const server = new McpServer({ name: 'Vapi MCP', version }, { debouncedNotificationMethods: ['notifications/tools/list_changed'] });
registerAllTools(server, vapiClient, {
  callHealth: process.env.VAPI_MCP_CALL_HEALTH === 'true',
  legacyKnowledgeTools: process.env.VAPI_MCP_LEGACY_KNOWLEDGE_TOOLS !== 'false',
});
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
