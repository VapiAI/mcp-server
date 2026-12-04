import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { VapiClient } from '@vapi-ai/server-sdk';

import { PublicSkills } from '../knowledge/skills.js';
import { registerAssistantTools } from './assistant.js';
import { registerCallTools } from './call.js';
import { registerPhoneNumberTools } from './phone-number.js';
import { registerSimulationTools } from './simulation.js';
import { registerToolTools } from './tool.js';
import { registerKnowledgeTool } from './knowledge.js';
import { registerCallHealthTools } from './call-health.js';

// options.callHealth lists the goal and Call Health issue tools. The caller
// decides per connection (the hosted server from the org's `call-health`
// flag); there is no environment default here, so one host setting cannot
// list them on every connection it serves.
export const registerAllTools = (
  server: McpServer,
  vapiClient: VapiClient,
  options: { callHealth?: boolean } = {}
) => {
  registerKnowledgeTool(server, vapiClient, new PublicSkills());
  registerAssistantTools(server, vapiClient);
  registerCallTools(server, vapiClient);
  registerPhoneNumberTools(server, vapiClient);
  registerToolTools(server, vapiClient);
  registerSimulationTools(server, vapiClient);
  if (options.callHealth) registerCallHealthTools(server, vapiClient);
};
