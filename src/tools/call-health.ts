import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { VapiClient } from '@vapi-ai/server-sdk';

// Goal and Call Health issue tools, registered only when the caller passes
// `callHealth: true`. They call the API's extended routes through
// extendedApiRequest. The tools land in the next change.
export const registerCallHealthTools = (_server: McpServer, _vapiClient: VapiClient) => {};
