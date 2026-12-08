import { registerValidatedTool } from './validation.js';
import { creates, readOnly, updates } from './annotations.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { VapiError, type Vapi, type VapiClient } from '@vapi-ai/server-sdk';

import { transformPhoneNumberOutput } from '../transformers/index.js';
import { createToolHandler, prepareWrite } from './utils.js';
import {
  CreatePhoneNumberInputSchema,
  GetPhoneNumberInputSchema,
  ListInputSchema,
  UpdatePhoneNumberInputSchema,
} from '../schemas/index.js';
import { createV1ListHandler } from './list.js';
import { selectResourceDetails } from './resource-details.js';

async function requireSavedAssistant(vapiClient: VapiClient, assistantId: string) {
  const assistant = await vapiClient.assistants.get({ id: assistantId });
  if (!assistant?.id) {
    throw new VapiError({ statusCode: 404, body: { message: 'Assistant not found' } });
  }
}

export const registerPhoneNumberTools = (
  server: McpServer,
  vapiClient: VapiClient
) => {
  registerValidatedTool(
    server,
    'list_phone_numbers',
    {
      description: 'Lists up to 10 Vapi phone numbers and their configured assistant, squad, or workflow IDs',
      inputSchema: ListInputSchema,
      annotations: readOnly('List Phone Numbers'),
    },
    createV1ListHandler(request => vapiClient.phoneNumbers.list(request), transformPhoneNumberOutput)
  );

  registerValidatedTool(
    server,
    'get_phone_number',
    {
      description: 'Returns API-shaped phone number details. Use fields to load provider configuration.',
      inputSchema: GetPhoneNumberInputSchema,
      annotations: readOnly('Get Phone Number'),
    },
    createToolHandler(async (data) => {
      const phoneNumber = await vapiClient.phoneNumbers.get({
        id: data.phoneNumberId,
      });
      return selectResourceDetails(
        phoneNumber as unknown as Record<string, unknown>,
        ['id', 'createdAt', 'updatedAt', 'name', 'number', 'status', 'provider', 'assistantId', 'providerResourceId'],
        data
      );
    })
  );

  registerValidatedTool(
    server,
    'create_phone_number',
    {
      description: 'Provisions a free Vapi-managed US phone number in the requested area code and routes its inbound calls to a saved assistant.',
      inputSchema: CreatePhoneNumberInputSchema,
      annotations: creates('Create Free Vapi Phone Number', true),
      recovery: { uncertain: 'Use list_phone_numbers to check for the new number before retrying.' },
    },
    createToolHandler(async ({ numberDesiredAreaCode, assistantId }) => {
      await prepareWrite(() => requireSavedAssistant(vapiClient, assistantId));
      // Provisioning can succeed even when the response is lost.
      const phoneNumber = await vapiClient.phoneNumbers.create(
        { provider: 'vapi', numberDesiredAreaCode, assistantId },
        { maxRetries: 0 }
      );
      return { ...transformPhoneNumberOutput(phoneNumber), provider: phoneNumber.provider };
    })
  );

  registerValidatedTool(
    server,
    'update_phone_number',
    {
      description: 'Routes inbound calls on an existing Vapi phone number to a saved assistant, replacing any current assistant, squad, or workflow route.',
      inputSchema: UpdatePhoneNumberInputSchema,
      annotations: updates('Update Phone Number Routing'),
      _meta: { 'anthropic/requiresUserInteraction': true },
    },
    createToolHandler(async ({ phoneNumberId, assistantId }) => {
      const provider = await prepareWrite(async () => {
        const phoneNumber = await vapiClient.phoneNumbers.get({ id: phoneNumberId });
        if (!phoneNumber?.provider) {
          throw new VapiError({ statusCode: 404, body: { message: 'Phone number not found' } });
        }
        await requireSavedAssistant(vapiClient, assistantId);
        return phoneNumber.provider;
      });
      // The API accepts null to clear routes, but SDK v3 types only model omission.
      const clearedRoutes = { squadId: null, workflowId: null } as unknown as
        Pick<Vapi.UpdatePhoneNumbersRequestBody, 'squadId' | 'workflowId'>;
      const body = { provider, assistantId, ...clearedRoutes };
      const phoneNumber = await vapiClient.phoneNumbers.update({ id: phoneNumberId, body });
      return transformPhoneNumberOutput(phoneNumber);
    })
  );
};
