#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { Catalog } from './catalog.js';
import { Upstream, isLoopback } from './http.js';
import { buildServer } from './server.js';
import { registerSecret } from './redact.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export { isLoopback };

async function main() {
  const baseUrl = process.env.VAPI_BASE_URL;
  const token = process.env.VAPI_TOKEN;
  if (!baseUrl || !isLoopback(baseUrl)) {
    console.error(`Refusing to start: VAPI_BASE_URL must be a loopback URL (got ${baseUrl ? JSON.stringify(baseUrl) : 'nothing'}).`);
    process.exit(2);
  }
  if (!token) {
    console.error('Refusing to start: VAPI_TOKEN is not set.');
    process.exit(2);
  }
  // Docs and skills come only from a loopback mirror of their public hosts; unset = unavailable.
  const knowledgeMirrorUrl = process.env.KNOWLEDGE_MIRROR_URL || undefined;
  if (knowledgeMirrorUrl && !isLoopback(knowledgeMirrorUrl)) {
    console.error(`Refusing to start: KNOWLEDGE_MIRROR_URL must be a loopback URL (got ${JSON.stringify(knowledgeMirrorUrl)}).`);
    process.exit(2);
  }
  registerSecret(token);
  const readOnly = /^(1|true|yes)$/i.test(process.env.VAPI_MCP_READ_ONLY ?? '');
  const catalog = Catalog.load(root);
  const server = buildServer(catalog, new Upstream(baseUrl, token), { readOnly, knowledgeMirrorUrl });
  await server.connect(new StdioServerTransport());
  console.error(`vapi-v3-prototype: ${catalog.ops.length} operations (${catalog.excluded.length} excluded of ${catalog.totalInSpec})${readOnly ? ', read-only' : ''}${knowledgeMirrorUrl ? ', docs/skills via mirror' : ', docs/skills unavailable'}`);
}

main().catch(e => { console.error(e); process.exit(1); });
