#!/usr/bin/env node

import { readFileSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { registerAllTools } from './tools/index.js';
import { createVapiClient } from './client.js';
import { redactErrorMessage } from './utils/credential-redaction.js';

import dotenv from 'dotenv';
dotenv.config();

const packageMetadata = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8')
) as { version: string };

function createMcpServer() {
  const vapiToken = process.env.VAPI_TOKEN;
  if (!vapiToken) {
    throw new Error('VAPI_TOKEN environment variable is required');
  }

  const vapiClient = createVapiClient(vapiToken);

  const mcpServer = new McpServer({
    name: 'Vapi MCP',
    version: packageMetadata.version,
  }, { debouncedNotificationMethods: ['notifications/tools/list_changed'] });

  registerAllTools(mcpServer, vapiClient, {
    callHealth: process.env.VAPI_MCP_CALL_HEALTH === 'true',
    skills: process.env.VAPI_MCP_SKILLS === 'true',
    legacyKnowledgeTools: process.env.VAPI_MCP_LEGACY_KNOWLEDGE_TOOLS !== 'false',
  });

  return mcpServer;
}

async function main() {
  try {
    const mcpServer = createMcpServer();

    const transport = new StdioServerTransport();
    await mcpServer.connect(transport);

    setupShutdownHandler(mcpServer);
  } catch (err) {
    console.error('Failed to start MCP server:', redactErrorMessage(err));
    process.exit(1);
  }
}

function setupShutdownHandler(mcpServer: McpServer) {
  process.on('SIGINT', async () => {
    try {
      await mcpServer.close();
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
