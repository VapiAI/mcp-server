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
import { registerSaveGoalTool } from './goal.js';
import type { CallHealthAvailability } from './call-health-availability.js';

export { callHealthAvailability, resolveCallHealth } from './call-health-availability.js';
export type { CallHealthAvailability } from './call-health-availability.js';

// The API gates these two sets separately: the goal and Call Health issue
// reads and issue triage follow enrollment (options.callHealth), and save_goal
// follows the call-health flag (options.goalWrites). A goal write enrolls the
// organization, so goalWrites also lists the reads: the tool list is fixed per
// connection, and an org saving its first goal can then read it back. The
// caller decides per connection, normally from callHealthAvailability with
// that connection's credential; there is no environment default here, so one
// host setting cannot list them on every connection it serves.
export const registerAllTools = (
  server: McpServer,
  vapiClient: VapiClient,
  options: Partial<CallHealthAvailability> = {}
) => {
  registerDocsTools(server);
  registerAssistantTools(server, vapiClient);
  registerCallTools(server, vapiClient);
  registerPhoneNumberTools(server, vapiClient);
  registerToolTools(server, vapiClient);
  registerApiSchemaTools(server, vapiClient);
  registerSkillTools(server);
  registerSimulationTools(server, vapiClient);
  if (options.callHealth || options.goalWrites) registerCallHealthTools(server, vapiClient);
  if (options.goalWrites) registerSaveGoalTool(server, vapiClient);
};
