// Load exactly the built package registrations, with isolated transport and API credentials.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createVapiClient } from '../dist/client.js';
import { registerAllTools } from '../dist/tools/index.js';

if (['VAPI_STAGING_TOKEN', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY'].some(key => key in process.env)) {
  throw new Error('Runner credentials must stay in the host');
}
const baseUrl = process.env.VAPI_BASE_URL;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(baseUrl ?? '')) throw new Error('Expected a trial proxy');
const request = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.origin !== baseUrl) throw new Error('External requests disabled in evaluation');
  return request(input, { ...init, redirect: 'error' });
};
const server = new McpServer({ name: 'Vapi MCP', version: 'eval' });
registerAllTools(server, createVapiClient(process.env.VAPI_TOKEN, { baseUrl, maxRetries: 0 }), {
  legacyKnowledgeTools: true,
});
await server.connect(new StdioServerTransport());
