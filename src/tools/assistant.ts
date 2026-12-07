import { registerValidatedTool } from './validation.js';
import { creates, readOnly, updates } from './annotations.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { VapiClient, Vapi } from '@vapi-ai/server-sdk';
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
import { selectResourceDetails } from './resource-details.js';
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
        'Reuse the returned assistant ID with create_call to start conversations. ' +
        'For optional guidance on designing the agent and planning its configuration, load the public create-assistant skill with load_skill({"name":"create-assistant"}).',
      inputSchema: CreateAssistantInputSchema,
      annotations: creates('Create Assistant'),
    },
    createToolHandler(async (data) => {
      //   console.log('create_assistant', data);
      const createAssistantDto = transformAssistantInput(data);
      const assistant = await vapiClient.assistants.create(createAssistantDto);
      return transformAssistantOutput(assistant);
    })
  );

  registerValidatedTool(
    server,
    'get_assistant',
    {
      description: 'Gets a compact assistant summary. Request fields to read the saved prompt, model settings, or attachments and verify an edit.',
      inputSchema: GetAssistantInputSchema,
      annotations: readOnly('Get Assistant'),
    },
    createToolHandler(async (data) => {
      const assistantId = data.assistantId;
      try {
        const assistant = await vapiClient.assistants.get({ id: assistantId });
        if (!assistant) {
          throw new Error(`Assistant with ID ${assistantId} not found`);
        }
        if (data.fields?.length) {
          return selectResourceDetails(assistant as unknown as Record<string, unknown>, ['id', 'name'], data);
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
        'Updates a saved assistant. A provider, model, or voice ID switch replaces that component\'s settings. ' +
        'get_assistant shows a summary. Before switching, inspect full settings in the dashboard or Assistant API. ' +
        'Use get_api_schema or ask_vapi_docs to verify the target supports the features and languages needed. ' +
        'Reapply compatible settings this tool accepts. ' +
        'Flag important settings that would be lost. Use the dashboard or API for other fields.',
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
