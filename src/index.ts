#!/usr/bin/env node

import { readFileSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { registerAllTools } from './tools/index.js';
import { createVapiClient } from './client.js';
import { localApiBaseUrl, localOAuthToken } from './local-oauth.js';
import { redactErrorMessage } from './utils/credential-redaction.js';

import dotenv from 'dotenv';
dotenv.config();

const packageMetadata = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8')
) as { version: string };

const productionOAuthEnv: NodeJS.ProcessEnv = {
  VAPI_OAUTH_ISSUER: 'https://auth.mcp.vapi.ai',
  VAPI_OAUTH_CLIENT_ID: 'client_01M8SK95EGHZZJCH3CPZK7CHAW',
  VAPI_OAUTH_AUDIENCE: 'https://api.vapi.ai',
  VAPI_BASE_URL: 'https://api.vapi.ai',
};

function oauthEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const keys = Object.keys(productionOAuthEnv);
  const custom = Object.fromEntries(keys.map(key => [key, env[key]?.trim()]));
  const values = Object.values(custom);
  if (!values.some(Boolean)) return productionOAuthEnv;
  if (!values.every(Boolean)) {
    throw new Error('To use --oauth with a custom connector, set ' + keys.join(', ') + '.');
  }
  return custom;
}

function createMcpServer(env = process.env) {
  const vapiClient = createVapiClient(env.VAPI_TOKEN || localOAuthToken(env), {
    baseUrl: localApiBaseUrl(env),
  });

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
    const env = process.argv.slice(2).includes('--oauth')
      ? oauthEnvironment(process.env)
      : process.env;
    const mcpServer = createMcpServer(env);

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
