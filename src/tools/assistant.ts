import { registerValidatedTool } from './validation.js';
import { creates, readOnly, updates } from './annotations.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { VapiClient, Vapi } from '@vapi-ai/server-sdk';
import {
  ListInputSchema,
  CreateAssistantInputSchema,
  CreateAssistantWithSkillsInputSchema,
  GetAssistantInputSchema,
  UpdateAssistantInputSchema,
  UpdateAssistantWithSkillsInputSchema,
} from '../schemas/index.js';
import {
  transformAssistantInput,
  transformAssistantOutput,
  transformUpdateAssistantInput,
} from '../transformers/index.js';
import { containsRedactionMarker, redactErrorMessage, ReplacementCredentialsRequiredError } from '../utils/credential-redaction.js';
import { createToolHandler, prepareWrite } from './utils.js';
import { selectResourceDetails } from './resource-details.js';
import { createV1ListHandler } from './list.js';

function checkedAssistantWrite<T>(body: T): T {
  if (containsRedactionMarker(body)) {
    throw new ReplacementCredentialsRequiredError(
      'Redacted display values cannot be saved. Supply replacement credentials for those values.'
    );
  }
  return body;
}

// options.skills adds skillIds and skillRefs to create_assistant and
// update_assistant. Without it their schemas are unchanged, and an update
// still keeps the assistant's skills (see transformUpdateAssistantInput).
export const registerAssistantTools = (
  server: McpServer,
  vapiClient: VapiClient,
  options: { skills?: boolean } = {}
) => {
  // One schema type for both variants: the skill fields are optional.
  const createInputSchema = (options.skills ? CreateAssistantWithSkillsInputSchema : CreateAssistantInputSchema) as
    typeof CreateAssistantWithSkillsInputSchema;
  const updateInputSchema = (options.skills ? UpdateAssistantWithSkillsInputSchema : UpdateAssistantInputSchema) as
    typeof UpdateAssistantWithSkillsInputSchema;

  registerValidatedTool(
    server,
    'list_assistants',
    {
      description: 'Lists up to 10 Vapi assistants',
      inputSchema: ListInputSchema,
      annotations: readOnly('List Assistants'),
    },
    createV1ListHandler(request => vapiClient.assistants.list(request), transformAssistantOutput)
  );

  registerValidatedTool(
    server,
    'create_assistant',
    {
      description:
        'Creates a saved Vapi voice agent configuration: its instructions, language model, voice, transcription settings, opening message, and callable tools. ' +
        'Reuse the returned assistant ID with create_call to start conversations. ' +
        'For optional guidance on designing the agent and planning its configuration, load the public create-assistant skill with read_vapi({"mode":"load_skill","name":"create-assistant"}).',
      inputSchema: createInputSchema,
      annotations: creates('Create Assistant'),
    },
    createToolHandler(async (data) => {
      const createAssistantDto = await prepareWrite(async () => checkedAssistantWrite(transformAssistantInput(data)));
      const assistant = await vapiClient.assistants.create(createAssistantDto);
      return transformAssistantOutput(assistant);
    })
  );

  registerValidatedTool(
    server,
    'get_assistant',
    {
      description: 'Assistant summary. Request omitted settings via fields, e.g. model.messages, model.maxTokens, or artifactPlan.structuredOutputIds.',
      inputSchema: GetAssistantInputSchema,
      annotations: readOnly('Get Assistant'),
    },
    createToolHandler(async (data) => {
      const assistantId = data.id;
      try {
        const assistant = await vapiClient.assistants.get({ id: assistantId });
        if (!assistant) {
          throw new Error(`Assistant with ID ${assistantId} not found`);
        }
        if (data.fields?.length) {
          return selectResourceDetails(assistant, ['id', 'name', ...data.fields]);
        }
        return transformAssistantOutput(assistant);
      } catch (error: any) {
        console.error(`Error getting assistant: ${redactErrorMessage(error)}`);
        throw error;
      }
    })
  );

  registerValidatedTool(
    server,
    'update_assistant',
    {
      description:
        'Updates a saved assistant. Changing provider, model, or voice ID replaces that component\'s settings. ' +
        'Before switching, inspect the full configuration in the dashboard or Assistant API. ' +
        'Use read_vapi to check target API support or load the public create-assistant skill. ' +
        'Reapply compatible settings and flag important settings that would be lost.',
      inputSchema: updateInputSchema,
      annotations: updates('Update Assistant'),
    },
    createToolHandler(async (data) => {
      const assistantId = data.id;
      const updateAssistantDto = await prepareWrite(async () => {
        const existingAssistant = await vapiClient.assistants.get({ id: assistantId });
        if (!existingAssistant) {
          throw new Error(`Assistant with ID ${assistantId} not found`);
        }
        return checkedAssistantWrite(transformUpdateAssistantInput(data, existingAssistant));
      });
      const updatedAssistant = await vapiClient.assistants.update({
        ...updateAssistantDto,
        id: assistantId,
      });
      return transformAssistantOutput(updatedAssistant);
    })
  );
};
