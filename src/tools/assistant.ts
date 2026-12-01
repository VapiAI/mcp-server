import { registerValidatedTool } from './validation.js';
import { creates, readOnly, updates } from './annotations.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { VapiClient } from '@vapi-ai/server-sdk';
import { getAssistantDefaults } from '../assistant-defaults.js';
import {
  ListInputSchema,
  CreateAssistantInputSchema,
  GetAssistantInputSchema,
  UpdateAssistantInputSchema,
} from '../schemas/index.js';
import {
  transformAssistantInput,
  transformAssistantOutput,
  transformUpdateAssistantInput,
} from '../transformers/index.js';
import { redactErrorMessage } from '../utils/credential-redaction.js';
import { createToolHandler, prepareWrite } from './utils.js';
import { createV1ListHandler } from './list.js';

export const registerAssistantTools = (
  server: McpServer,
  vapiClient: VapiClient
) => {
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
        'Leave llm, voice, and transcriber unset to use the current dashboard preset unless the user asks for a specific provider, model, or voice. ' +
        'Reuse the returned assistant ID with create_call to start conversations. ' +
        'For optional guidance on designing the agent and planning its configuration, load the public create-assistant skill with load_skill({"name":"create-assistant"}).',
      inputSchema: CreateAssistantInputSchema,
      annotations: creates('Create Assistant'),
    },
    createToolHandler(async (data) => {
      const defaults = data.llm && data.voice && data.transcriber
        ? undefined
        : await prepareWrite(() => getAssistantDefaults(vapiClient));
      const createAssistantDto = transformAssistantInput(data, defaults);
      const assistant = await vapiClient.assistants.create(createAssistantDto);
      return transformAssistantOutput(assistant);
    })
  );

  registerValidatedTool(
    server,
    'get_assistant',
    {
      description: 'Gets a Vapi assistant by ID',
      inputSchema: GetAssistantInputSchema,
      annotations: readOnly('Get Assistant'),
    },
    createToolHandler(async (data) => {
      //   console.log('get_assistant', data);
      const assistantId = data.assistantId;
      try {
        const assistant = await vapiClient.assistants.get({ id: assistantId });
        if (!assistant) {
          throw new Error(`Assistant with ID ${assistantId} not found`);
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
        'Updates a saved Vapi voice agent\'s instructions, language model, voice, transcription settings, opening message, or attached tool IDs. ' +
        'Use this to refine an existing agent\'s configuration for future calls. ' +
        'For optional guidance on agent design, provider choices, and configuration, load the public create-assistant skill with load_skill({"name":"create-assistant"}).',
      inputSchema: UpdateAssistantInputSchema,
      annotations: updates('Update Assistant'),
    },
    createToolHandler(async (data) => {
      const assistantId = data.assistantId;
      const updateAssistantDto = await prepareWrite(async () => {
        const existingAssistant = await vapiClient.assistants.get({ id: assistantId });
        if (!existingAssistant) {
          throw new Error(`Assistant with ID ${assistantId} not found`);
        }
        return transformUpdateAssistantInput(data, existingAssistant);
      });
      const updatedAssistant = await vapiClient.assistants.update({
        ...updateAssistantDto,
        id: assistantId,
      });
      return transformAssistantOutput(updatedAssistant);
    })
  );
};
