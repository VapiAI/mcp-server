import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { VapiClient } from '@vapi-ai/server-sdk';

import { registerDocsTools } from './docs.js';
import { registerAssistantTools } from './assistant.js';
import { registerCallTools } from './call.js';
import { registerPhoneNumberTools } from './phone-number.js';
import { registerSimulationTools } from './simulation.js';
import { registerToolTools } from './tool.js';
import { registerSkillTools } from './skills.js';
import { registerApiSchemaTools } from './api-schema.js';
import { registerCallHealthTools } from './call-health.js';

export { callHealthAvailable, resolveCallHealth } from './call-health-availability.js';

// options.callHealth lists the goal and Call Health issue tools. The caller
// decides per connection, normally from callHealthAvailable with that
// connection's credential; there is no environment default here, so one host
// setting cannot list them on every connection it serves.
export const registerAllTools = (
  server: McpServer,
  vapiClient: VapiClient,
  options: { callHealth?: boolean } = {}
) => {
  registerDocsTools(server);
  registerAssistantTools(server, vapiClient);
  registerCallTools(server, vapiClient);
  registerPhoneNumberTools(server, vapiClient);
  registerToolTools(server, vapiClient);
  registerApiSchemaTools(server, vapiClient);
  registerSkillTools(server);
  registerSimulationTools(server, vapiClient);
  if (options.callHealth) registerCallHealthTools(server, vapiClient);
};
