#!/usr/bin/env node

import { readFileSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio, type StdioServerHandle } from '@modelcontextprotocol/server/stdio';
import { registerAllTools } from './tools/index.js';
import { createVapiClient } from './client.js';
import { redactErrorMessage } from './utils/credential-redaction.js';

import dotenv from 'dotenv';
dotenv.config();

const packageMetadata = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8')
) as { version: string };

function requireVapiToken() {
  const vapiToken = process.env.VAPI_TOKEN;
  if (!vapiToken) {
    throw new Error('VAPI_TOKEN environment variable is required');
  }
  return vapiToken;
}

function createMcpServer() {
  const vapiClient = createVapiClient(requireVapiToken());

  const mcpServer = new McpServer({
    name: 'Vapi MCP',
    version: packageMetadata.version,
  }, { debouncedNotificationMethods: ['notifications/tools/list_changed'] });

  registerAllTools(mcpServer, vapiClient, {
    callHealth: process.env.VAPI_MCP_CALL_HEALTH === 'true',
    legacyKnowledgeTools: process.env.VAPI_MCP_LEGACY_KNOWLEDGE_TOOLS !== 'false',
  });

  return mcpServer;
}

async function main() {
  try {
    // serveStdio builds the server when the first message arrives, so check
    // the token now to keep failing at startup.
    requireVapiToken();

    // One factory serves both protocol generations: 2025-era clients that
    // send initialize, and 2026-07-28 clients that send server/discover.
    const stdio = serveStdio(createMcpServer);

    setupShutdownHandler(stdio);
  } catch (err) {
    console.error('Failed to start MCP server:', redactErrorMessage(err));
    process.exit(1);
  }
}

function setupShutdownHandler(stdio: StdioServerHandle) {
  process.on('SIGINT', async () => {
    try {
      await stdio.close();
      process.exit(0);
    } catch (err) {
      process.exit(1);
    }
  });
}

main().catch((err) => {
  console.error('Fatal error:', redactErrorMessage(err));
  process.exit(1);
});

export { createMcpServer };
