import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { VapiClient } from '@vapi-ai/server-sdk';

import { registerAssistantTools } from './assistant.js';
import { registerCallTools } from './call.js';
import { registerCallHealthTools } from './call-health.js';
import { registerLegacyKnowledgeTools } from './legacy-knowledge.js';
import { registerPhoneNumberTools } from './phone-number.js';
import { registerSkillTools } from './skill.js';
import { registerKnowledgeTool } from './read-vapi/index.js';
import { PublicSkills } from './read-vapi/modes/skills.js';
import { registerSimulationTools } from './simulation.js';
import { registerToolTools } from './tool.js';

// options.callHealth lists the goal and Call Health issue tools, and
// options.skills the assistant skill tools plus skillIds/skillRefs on
// create_assistant and update_assistant. The caller decides per connection
// (the hosted server from the org's `call-health` and `enable-skills` flags);
// there is no environment default here, so one host setting cannot list them
// on every connection it serves.
export const registerAllTools = (
  server: McpServer,
  vapiClient: VapiClient,
  options: { callHealth?: boolean; skills?: boolean; legacyKnowledgeTools?: boolean } = {}
) => {
  const skills = new PublicSkills();
  registerKnowledgeTool(server, vapiClient, skills);
  const legacyTools = registerLegacyKnowledgeTools(server, vapiClient, skills);
  const setLegacyKnowledgeToolsEnabled = (enabled: boolean) => {
    // The SDK sends notifications/tools/list_changed when a registered tool changes.
    for (const tool of legacyTools) {
      if (tool.enabled !== enabled) tool.update({ enabled });
    }
  };
  setLegacyKnowledgeToolsEnabled(options.legacyKnowledgeTools ?? true);
  registerAssistantTools(server, vapiClient, { skills: options.skills });
  registerCallTools(server, vapiClient);
  registerPhoneNumberTools(server, vapiClient);
  registerToolTools(server, vapiClient);
  registerSimulationTools(server, vapiClient);
  if (options.callHealth) registerCallHealthTools(server, vapiClient);
  if (options.skills) registerSkillTools(server, vapiClient);
  return { setLegacyKnowledgeToolsEnabled };
};
