import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { VapiClient } from '@vapi-ai/server-sdk';

import { registerAssistantTools } from './assistant.js';
import { registerCallTools } from './call.js';
import { registerCallHealthTools } from './call-health.js';
import { interceptRemovedToolCalls } from './removed-tools.js';
import { registerPhoneNumberTools } from './phone-number.js';
import { registerKnowledgeTool } from './read-vapi/index.js';
import { PublicSkills } from './read-vapi/modes/skills.js';
import { registerSimulationTools } from './simulation.js';
import { registerToolTools } from './tool.js';

// options.callHealth lists the goal and Call Health issue tools. The caller
// decides per connection (the hosted server from the org's `call-health`
// flag); there is no environment default here, so one host setting cannot
// list them on every connection it serves.
export const registerAllTools = (
  server: McpServer,
  vapiClient: VapiClient,
  options: { callHealth?: boolean } = {}
) => {
  const skills = new PublicSkills();
  registerKnowledgeTool(server, vapiClient, skills);
  registerAssistantTools(server, vapiClient);
  registerCallTools(server, vapiClient);
  registerPhoneNumberTools(server, vapiClient);
  registerToolTools(server, vapiClient);
  registerSimulationTools(server, vapiClient);
  if (options.callHealth) registerCallHealthTools(server, vapiClient);
  interceptRemovedToolCalls(server);
};
