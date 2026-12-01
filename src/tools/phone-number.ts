import { registerValidatedTool } from './validation.js';
import { readOnly, updates } from './annotations.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { VapiError, type Vapi, type VapiClient } from '@vapi-ai/server-sdk';

import { transformPhoneNumberOutput } from '../transformers/index.js';
import { createToolHandler, prepareWrite } from './utils.js';
import { ListInputSchema, GetPhoneNumberInputSchema, UpdatePhoneNumberInputSchema } from '../schemas/index.js';
import { createV1ListHandler } from './list.js';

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
      description: 'Gets details of a specific phone number',
      inputSchema: GetPhoneNumberInputSchema,
      annotations: readOnly('Get Phone Number'),
    },
    createToolHandler(async (data) => {
      const phoneNumberId = data.phoneNumberId;
      const phoneNumber = await vapiClient.phoneNumbers.get({
        id: phoneNumberId,
      });
      return transformPhoneNumberOutput(phoneNumber);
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
        const assistant = await vapiClient.assistants.get({ id: assistantId });
        if (!assistant?.id) {
          throw new VapiError({ statusCode: 404, body: { message: 'Assistant not found' } });
        }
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
