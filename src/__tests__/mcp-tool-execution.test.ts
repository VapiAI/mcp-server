import { afterAll, beforeAll, describe, expect, jest, test } from '@jest/globals';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { VapiClient, VapiError } from '@vapi-ai/server-sdk';
import { registerAllTools } from '../tools/index.js';
import { parseToolResponse } from '../utils/response.js';
import { redactCredentials, redactErrorMessage } from '../utils/credential-redaction.js';

const timestamp = '2026-01-01T00:00:00.000Z';

test.each([
  { nested: { password: 'a"sdk-secret\\canarytail' }, message: 'failed' },
  { nested: { server: { headers: { Cookie: 'session=sdk-secret; auth=canarytail', 'X-Region': 'sdk-secret' } } } },
  { url: 'https://example.test/?a%70i_key=sdk-secret&API_KEY=canarytail&region=us' },
])('real Vapi SDK error body is redacted across MCP and stderr: %j', async (body) => {
  let attempts = 0;
  const vapi = new VapiClient({ token: 'test-token', fetch: async () => {
    attempts++;
    return new Response(JSON.stringify(body), { status: 400, headers: { 'content-type': 'application/json' } });
  } });
  const server = new McpServer({ name: 'sdk-redaction', version: '0' });
  registerAllTools(server, vapi);
  const client = new Client({ name: 'sdk-redaction-client', version: '0' });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await server.connect(st);
  await client.connect(ct);
  const diagnostic = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const result = await client.callTool({ name: 'get_assistant', arguments: { assistantId: '00000000-0000-4000-8000-000000000001' } });
    const output = JSON.stringify(result) + JSON.stringify(diagnostic.mock.calls);
    expect(output).not.toContain('sdk-secret');
    expect(output).not.toContain('canarytail');
    expect(attempts).toBe(1);
  } finally {
    diagnostic.mockRestore();
    await client.close();
    await server.close();
  }
});

const assistant = {
  id: '00000000-0000-4000-8000-000000000001',
  orgId: '00000000-0000-4000-8000-000000000005',
  createdAt: timestamp,
  updatedAt: timestamp,
  name: 'Compatibility Assistant',
  model: {
    provider: 'openai',
    model: 'gpt-4o',
    toolIds: ['00000000-0000-4000-8000-000000000004'],
    temperature: 0.3,
    messages: [{ role: 'system', content: 'Existing prompt' }],
  },
  voice: {
    provider: '11labs',
    voiceId: 'sarah',
    model: 'eleven_turbo_v2_5',
  },
  transcriber: {
    provider: 'deepgram',
    model: 'nova-3',
    language: 'en',
    numerals: true,
    keyterm: ['Existing'],
    smartFormat: true,
  },
} satisfies Assistant;

type Assistant = Awaited<ReturnType<VapiClient['assistants']['get']>>;

const call = {
  id: '00000000-0000-4000-8000-000000000002',
  createdAt: timestamp,
  updatedAt: timestamp,
  status: 'ended',
  endedReason: 'customer-ended-call',
  assistantId: assistant.id,
  phoneNumberId: '00000000-0000-4000-8000-000000000003',
  customer: { number: '+15555550100' },
};

const phoneNumber = {
  id: '00000000-0000-4000-8000-000000000003',
  provider: 'vapi',
  createdAt: timestamp,
  updatedAt: timestamp,
  name: 'Compatibility Number',
  number: '+15555550101',
  status: 'active',
};

const tool = {
  id: '00000000-0000-4000-8000-000000000004',
  createdAt: timestamp,
  updatedAt: timestamp,
  type: 'function',
  function: {
    name: 'compatibility_tool',
    description: 'Compatibility tool',
    parameters: { type: 'object', properties: {} },
  },
  server: {
    url: 'https://example.test/tools',
    headers: {},
  },
};

const apiSpec = {
  paths: {},
  components: {
    schemas: {
      CreateTransferCallToolDTO: { type: 'object' },
      TransferPlan: {
        type: 'object',
        properties: {
          mode: { type: 'string' },
          fallbackPlan: { $ref: '#/components/schemas/TransferFallbackPlan' },
        },
      },
      TransferFallbackPlan: { type: 'object' },
    },
  },
};

const vapiOperations = {
  fetch: jest.fn(async () => new Response(JSON.stringify(apiSpec))),
  assistants: {
    list: jest.fn(async () => [assistant]),
    get: jest.fn(async (): Promise<Assistant> => assistant),
    create: jest.fn(async () => assistant),
    update: jest.fn(async (_request: Partial<typeof assistant>) => assistant),
  },
  calls: {
    list: jest.fn(async () => [call]),
    get: jest.fn(async () => call),
    create: jest.fn(async () => call),
  },
  phoneNumbers: {
    create: jest.fn(async () => ({ ...phoneNumber, assistantId: assistant.id })),
    list: jest.fn(async () => [phoneNumber]),
    get: jest.fn(async () => phoneNumber),
    update: jest.fn(async () => ({ ...phoneNumber, assistantId: assistant.id })),
  },
  tools: {
    list: jest.fn(async () => [tool]),
    get: jest.fn(async () => tool),
    create: jest.fn(async () => tool),
    update: jest.fn(async () => tool),
  },
};

describe('MCP tool execution compatibility', () => {
  test('redacts complete cookie headers and retains credential references', () => {
    const text = redactErrorMessage(new Error('Cookie: session=synthetic-one; auth=synthetic-two'));
    expect(text).not.toContain('synthetic-one');
    expect(text).not.toContain('synthetic-two');
    expect(redactCredentials({ credentialId: 'safe-id', credentialIds: ['safe-id'] })).toEqual({ credentialId: 'safe-id', credentialIds: ['safe-id'] });
  });

  test('matches credential names consistently in results, errors, and query parameters', () => {
    const fields = {
      apiSecret: 'synthetic-secret',
      authToken: 'synthetic-secret',
      bearerToken: 'synthetic-secret',
      'Ocp-Apim-Subscription-Key': 'synthetic-secret',
    };
    const url = "https://example.test/?token=synthetic-secret'private-suffix&key=synthetic-secret&sig=synthetic-secret&auth=synthetic-secret&region=us";
    expect(redactCredentials(fields)).toEqual(
      Object.fromEntries(Object.keys(fields).map(name => [name, '[REDACTED]']))
    );
    expect(JSON.stringify(redactCredentials({ url }))).not.toMatch(/synthetic-secret|private-suffix/);
    const diagnostic = redactErrorMessage(new Error(`${url} ${JSON.stringify(fields)}`));
    expect(diagnostic).not.toMatch(/synthetic-secret|private-suffix/);
    expect(diagnostic).toContain('region=us');
  });

  test('redacts encoded URL keys and escaped JSON credential values', () => {
    const url = 'https://example.test/?a%70i_key=secret-one&API_KEY=secret-two&region=us';
    expect(JSON.stringify(redactCredentials({ url }))).not.toMatch(/secret-one|secret-two/);
    const body = JSON.stringify({ nested: { password: 'abc"TOPSECRET\\suffix' } });
    const result = redactErrorMessage(new Error(`${url} ${body}`));
    expect(result).not.toMatch(/secret-one|secret-two|TOPSECRET|suffix/);
    expect(result).toContain('region=us');
  });
  let server: McpServer;
  let client: Client;

  beforeAll(async () => {
    server = new McpServer({
      name: 'tool-execution-test-server',
      version: '0.0.0',
    });
    registerAllTools(server, vapiOperations as unknown as VapiClient);

    client = new Client({
      name: 'tool-execution-test-client',
      version: '0.0.0',
    });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
  });

  afterAll(async () => {
    await client.close();
    await server.close();
  });

  async function invoke(name: string, args: Record<string, unknown>) {
    const response = await client.callTool({ name, arguments: args });
    const parsed = parseToolResponse(response);
    expect(parsed?.error).toBeUndefined();
    return parsed;
  }

  test.each([
    [
      'list_assistants',
      vapiOperations.assistants.list,
      expect.objectContaining({
        id: assistant.id,
        name: assistant.name,
        llm: { provider: 'openai', model: 'gpt-4o' },
        toolIds: ['00000000-0000-4000-8000-000000000004'],
      }),
    ],
    [
      'list_calls',
      vapiOperations.calls.list,
      expect.objectContaining({
        id: call.id,
        status: 'ended',
        assistantId: assistant.id,
        customer: { number: '+15555550100' },
      }),
    ],
    [
      'list_phone_numbers',
      vapiOperations.phoneNumbers.list,
      expect.objectContaining({
        id: phoneNumber.id,
        name: phoneNumber.name,
        phoneNumber: '+15555550101',
        status: 'active',
      }),
    ],
    [
      'list_tools',
      vapiOperations.tools.list,
      expect.objectContaining({
        id: tool.id,
        type: 'function',
        name: 'compatibility_tool',
        description: 'Compatibility tool',
      }),
    ],
  ])('%s forwards the list limit and returns transformed results', async (
    name,
    listOperation,
    expectedResult
  ) => {
    const result = await invoke(name, {});

    expect(Array.isArray(result)).toBe(true);
    expect(result).toHaveLength(1);
    expect(result[0]).toEqual(expectedResult);
    expect(listOperation).toHaveBeenLastCalledWith({ limit: 11 });
  });

  test.each([
    [
      'get_assistant',
      { assistantId: assistant.id },
      vapiOperations.assistants.get,
      assistant.id,
    ],
    ['get_call', { callId: call.id }, vapiOperations.calls.get, call.id],
    [
      'get_phone_number',
      { phoneNumberId: phoneNumber.id },
      vapiOperations.phoneNumbers.get,
      phoneNumber.id,
    ],
    ['get_tool', { toolId: tool.id }, vapiOperations.tools.get, tool.id],
  ])('%s forwards its identifier and returns a transformed result', async (
    name,
    args,
    getOperation,
    expectedId
  ) => {
    const result = await invoke(name, args);
    expect(result.id).toBe(expectedId);
    expect(getOperation).toHaveBeenLastCalledWith({ id: expectedId });
  });

  test('get tools preserve their existing default MCP response contracts', async () => {
    const scheduledAt = '2026-01-02T00:00:00.000Z';
    vapiOperations.calls.get.mockResolvedValueOnce({
      ...call,
      schedulePlan: { earliestAt: scheduledAt },
      artifact: { transcript: 'Transcript is opt-in' },
    } as never);
    expect(await invoke('get_call', { callId: call.id })).toEqual({ ...call, scheduledAt });

    const squadId = '00000000-0000-4000-8000-000000000010';
    const workflowId = '00000000-0000-4000-8000-000000000011';
    vapiOperations.phoneNumbers.get.mockResolvedValueOnce({ ...phoneNumber, squadId, workflowId } as never);
    expect(await invoke('get_phone_number', { phoneNumberId: phoneNumber.id })).toEqual({
      id: phoneNumber.id, name: phoneNumber.name, createdAt: timestamp, updatedAt: timestamp,
      phoneNumber: phoneNumber.number, status: phoneNumber.status, squadId, workflowId,
    });

    expect(await invoke('get_tool', { toolId: tool.id })).toEqual({
      id: tool.id, createdAt: timestamp, updatedAt: timestamp, type: tool.type,
      ...tool.function, server: tool.server,
    });
  });

  test('returns a full transcript and message history in one MCP call', async () => {
    const transcript = 'Assistant: How can I help?\n'.repeat(1000);
    const messages = Array.from({ length: 60 }, (_, i) => ({
      role: 'assistant', message: `Message ${i}`.repeat(100), time: i,
    }));
    vapiOperations.calls.get.mockResolvedValueOnce({
      ...call,
      artifact: { transcript, messages, recordingUrl: 'https://example.test/recording' },
    } as never);
    expect(await invoke('get_call', {
      callId: call.id, fields: ['artifact.transcript', 'artifact.messages'],
    })).toEqual({ artifact: { transcript, messages } });
  });

  test('accepts more than six selected call fields', async () => {
    const fields = ['id', 'status', 'endedReason', 'type', 'cost', 'startedAt', 'endedAt', 'artifact.transcript'];
    vapiOperations.calls.get.mockResolvedValueOnce({
      ...call, status: 'ended', endedReason: 'customer-ended-call', type: 'webCall', cost: 0.1,
      startedAt: timestamp, endedAt: timestamp, artifact: { transcript: 'Hello' },
    } as never);
    const details = await invoke('get_call', { id: call.id, fields });
    expect(details.artifact).toEqual({ transcript: 'Hello' });
    expect(details._mcp).toBeUndefined();
  });

  test('returns complete ordinary details, preserves user keys, and reports unavailable fields', async () => {
    const destinations = Array.from({ length: 60 }, (_, i) => ({ type: 'number', number: `+1555555${String(i).padStart(4, '0')}`, transferPlan: { mode: 'warm-transfer' } }));
    const parameters = { type: 'object', properties: { password: { type: 'string' }, apiKey: { type: 'string' }, 'x.y': { type: 'number' } } };
    const sourceTool = { ...tool, destinations, function: { ...tool.function, parameters }, server: { url: 'https://user:pass@example.test/?api_key=secret&region=us', headers: { Authorization: 'secret', 'Content-Type': 'application/json' } } };
    vapiOperations.tools.get.mockResolvedValueOnce(sourceTool as never);
    const details = await invoke('get_tool', { toolId: tool.id, fields: ['destinations', 'function.parameters', 'server', 'absent'] });
    expect(details.destinations).toEqual(destinations);
    expect(details.function.parameters).toEqual(parameters);
    expect(details._mcp.unavailableFields).toEqual(['absent']);
    expect(JSON.stringify(details)).not.toContain('user:pass');
    expect(JSON.stringify(details)).not.toContain('api_key=secret');
    expect(details.server.headers.Authorization).toBe('[REDACTED]');
    vapiOperations.tools.get.mockResolvedValueOnce(sourceTool as never);
    const userKey = await invoke('get_tool', { toolId: tool.id, fields: ['/function/parameters/properties/x.y'] });
    expect(userKey.function.parameters.properties['x.y']).toEqual({ type: 'number' });
    const settings = { region: 'us', nested: { value: 'x'.repeat(20000) } };
    vapiOperations.phoneNumbers.get.mockResolvedValueOnce({ ...phoneNumber, providerSettings: settings } as never);
    const number = await invoke('get_phone_number', { phoneNumberId: phoneNumber.id, fields: ['providerSettings'] });
    expect(number).toEqual({ providerSettings: settings });
  });

  test.each(['destinations', '*'])('masks custom SIP headers in a %s selection', async (field) => {
    const sipHeaders = { 'X-Route': 'private-sip-value', Accept: 'application/sdp' };
    const destinations = [{ type: 'sip', sipUri: 'sip:queue@example.test', sipHeaders }];
    vapiOperations.tools.get.mockResolvedValueOnce({ ...tool, type: 'transferCall', destinations } as never);

    const result = await invoke('get_tool', { toolId: tool.id, fields: [field] });

    expect(result.destinations).toEqual([{
      ...destinations[0],
      sipHeaders: { 'X-Route': '[REDACTED]', Accept: 'application/sdp' },
    }]);
    expect(JSON.stringify(result)).not.toContain('private-sip-value');
    expect(sipHeaders['X-Route']).toBe('private-sip-value');
  });

  test('rejects a masked SIP header before writing a tool update', async () => {
    vapiOperations.tools.get.mockResolvedValueOnce({ ...tool, type: 'transferCall' } as never);
    const writes = vapiOperations.tools.update.mock.calls.length;

    const result = await client.callTool({
      name: 'update_tool',
      arguments: {
        id: tool.id,
        destinations: [{ type: 'sip', sipUri: 'sip:queue@example.test', sipHeaders: { 'X-Route': '[REDACTED]' } }],
      },
    });

    expect(result.structuredContent).toHaveProperty('error.code', 'REPLACEMENT_CREDENTIALS_REQUIRED');
    expect(vapiOperations.tools.update).toHaveBeenCalledTimes(writes);
  });

  const phoneNumberCreationArgs = { numberDesiredAreaCode: '415', assistantId: assistant.id };

  test('create_phone_number provisions and routes a Vapi number with retries disabled', async () => {
    const result = await invoke('create_phone_number', phoneNumberCreationArgs);

    expect(vapiOperations.assistants.get).toHaveBeenLastCalledWith({ id: assistant.id });
    expect(vapiOperations.phoneNumbers.create).toHaveBeenLastCalledWith(
      { provider: 'vapi', ...phoneNumberCreationArgs },
      { maxRetries: 0 }
    );
    expect(result).toMatchObject({
      id: phoneNumber.id, phoneNumber: phoneNumber.number, provider: 'vapi', assistantId: assistant.id,
    });
  });

  test.each([
    { assistantId: assistant.id },
    { numberDesiredAreaCode: 'any', assistantId: assistant.id },
  ])('create_phone_number provisions any available number for %j', async (args) => {
    const writes = vapiOperations.phoneNumbers.create.mock.calls.length;
    const result = await invoke('create_phone_number', args);

    expect(vapiOperations.phoneNumbers.create).toHaveBeenCalledTimes(writes + 1);
    expect(vapiOperations.phoneNumbers.create).toHaveBeenLastCalledWith(
      { provider: 'vapi', numberDesiredAreaCode: 'any', assistantId: assistant.id },
      { maxRetries: 0 }
    );
    expect(result).toMatchObject({ phoneNumber: phoneNumber.number, assistantId: assistant.id });
  });

  test.each([
    {},
    { ...phoneNumberCreationArgs, provider: 'twilio' },
    { ...phoneNumberCreationArgs, sipUri: 'sip:test@example.test' },
    { ...phoneNumberCreationArgs, number: '+14155550101' },
    { ...phoneNumberCreationArgs, numberDesiredAreaCode: '41x' },
    { ...phoneNumberCreationArgs, numberDesiredAreaCode: '1415' },
    { ...phoneNumberCreationArgs, assistantId: 'invalid' },
  ])('create_phone_number rejects invalid arguments before calling Vapi: %j', async (args) => {
    const reads = vapiOperations.assistants.get.mock.calls.length;
    const writes = vapiOperations.phoneNumbers.create.mock.calls.length;
    const result = await client.callTool({ name: 'create_phone_number', arguments: args });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toHaveProperty('validationError.code', 'INVALID_ARGUMENTS');
    expect(vapiOperations.assistants.get).toHaveBeenCalledTimes(reads);
    expect(vapiOperations.phoneNumbers.create).toHaveBeenCalledTimes(writes);
  });

  test('create_phone_number requires a saved assistant before provisioning', async () => {
    vapiOperations.assistants.get.mockRejectedValueOnce(new VapiError({ statusCode: 404 }));
    const writes = vapiOperations.phoneNumbers.create.mock.calls.length;
    const result = await client.callTool({ name: 'create_phone_number', arguments: phoneNumberCreationArgs });

    expect(result.structuredContent).toHaveProperty('error.outcome', 'failed');
    expect(result.structuredContent).toHaveProperty('error.code', 'HTTP_NOT_FOUND');
    expect(vapiOperations.phoneNumbers.create).toHaveBeenCalledTimes(writes);
  });

  test.each([
    'You have reached the maximum number of free phone numbers.',
    'You must provide a credit card payment method to create additional phone numbers.',
  ])('create_phone_number reports the known API refusal reason: %s', async (message) => {
    vapiOperations.phoneNumbers.create.mockRejectedValueOnce(new VapiError({
      statusCode: 400,
      body: { message: [message, 'private upstream detail'] },
    }));
    const result = await client.callTool({ name: 'create_phone_number', arguments: phoneNumberCreationArgs });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toHaveProperty('error.details', [message]);
    expect(JSON.stringify(result)).not.toContain('private upstream detail');
  });

  test.each(['628', '628, 650, 510'])('create_phone_number surfaces suggested area codes %s', async (areaCodes) => {
    vapiOperations.phoneNumbers.create.mockRejectedValueOnce(new VapiError({
      statusCode: 400,
      body: { message: `This area code is currently not available. Hint: Try one of ${areaCodes}.` },
    }));
    const result = await client.callTool({ name: 'create_phone_number', arguments: phoneNumberCreationArgs });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toHaveProperty('error.outcome', 'failed');
    expect(result.structuredContent).toHaveProperty('error.details', [
      `Vapi could not provision a free number in that area code. Suggested area codes: ${areaCodes}.`,
    ]);
    expect(parseToolResponse(result).error).toContain(`Suggested area codes: ${areaCodes}.`);
  });

  test.each([
    ['PHONE_NUMBER_AREA_CODE_UNAVAILABLE', '415', 'Confirm another US area code'],
    ['PHONE_NUMBER_INVENTORY_UNAVAILABLE', 'any', 'No eligible free US numbers were found in the carrier inventory search'],
  ])('create_phone_number preserves %s through error screening', async (code, numberDesiredAreaCode, recovery) => {
    vapiOperations.phoneNumbers.create.mockRejectedValueOnce(new VapiError({
      statusCode: 400,
      body: { code, message: 'private upstream detail' },
    }));
    const result = await client.callTool({
      name: 'create_phone_number',
      arguments: { assistantId: assistant.id, numberDesiredAreaCode },
    });

    expect(result).toMatchObject({
      isError: true,
      structuredContent: { error: { code, status: 400, outcome: 'failed', recovery: expect.stringContaining(recovery) } },
    });
    expect(parseToolResponse(result).error).toContain(code);
    expect(JSON.stringify(result)).not.toContain('private upstream detail');
  });

  test('create_phone_number screens unknown upstream codes', async () => {
    vapiOperations.phoneNumbers.create.mockRejectedValueOnce(new VapiError({
      statusCode: 400,
      body: {
        code: 'unsafe upstream code',
        message: 'This area code is currently not available. Hint: Try one of 628.',
        debug: 'private upstream detail',
      },
    }));
    const result = await client.callTool({ name: 'create_phone_number', arguments: phoneNumberCreationArgs });

    expect(result.structuredContent).toHaveProperty('error.code', 'HTTP_BAD_REQUEST');
    expect(result.structuredContent).not.toHaveProperty('error.details');
    expect(JSON.stringify(result)).not.toMatch(/unsafe upstream code|private upstream detail|628/);
  });

  test.each([
    ['628, 650, 510', true],
    ['628, 650, 510, 415', false],
    ['628, private upstream detail', false],
  ])('create_phone_number validates the area-code hint %s on a typed failure', async (areaCodes, valid) => {
    vapiOperations.phoneNumbers.create.mockRejectedValueOnce(new VapiError({
      statusCode: 400,
      body: {
        code: 'PHONE_NUMBER_AREA_CODE_UNAVAILABLE',
        message: `This area code is currently not available. Hint: Try one of ${areaCodes}.`,
      },
    }));
    const result = await client.callTool({ name: 'create_phone_number', arguments: phoneNumberCreationArgs });

    expect(result.structuredContent).toHaveProperty('error.code', 'PHONE_NUMBER_AREA_CODE_UNAVAILABLE');
    const text = parseToolResponse(result).error;
    if (valid) {
      expect(text).toContain(`Suggested area codes: ${areaCodes}.`);
    } else {
      expect(text).not.toContain('Suggested area codes');
    }
    expect(text).not.toContain('private upstream detail');
  });

  test.each([
    'This area code is currently not available. ',
    'This area code is currently not available. Hint: Try one of 628, private upstream detail.',
  ])('create_phone_number gives generic area code guidance when there is no valid hint: %s', async (message) => {
    vapiOperations.phoneNumbers.create.mockRejectedValueOnce(new VapiError({ statusCode: 400, body: { message } }));
    const result = await client.callTool({ name: 'create_phone_number', arguments: phoneNumberCreationArgs });

    expect(result.structuredContent).toHaveProperty('error.details', [
      'Vapi could not provision a free number in that area code. Try another US area code.',
    ]);
    expect(JSON.stringify(result)).not.toContain('private upstream detail');
  });

  test('create_phone_number directs callers to check inventory after an uncertain write', async () => {
    vapiOperations.phoneNumbers.create.mockRejectedValueOnce(new Error('Connection lost'));
    const result = await client.callTool({ name: 'create_phone_number', arguments: phoneNumberCreationArgs });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toHaveProperty('error.outcome', 'uncertain');
    expect(parseToolResponse(result).error).toContain('Use list_phone_numbers to check for the new number before retrying.');
  });

  test('update_phone_number changes inbound routing and list_phone_numbers reports it', async () => {
    const previous = {
      ...phoneNumber,
      provider: 'twilio',
      squadId: '00000000-0000-4000-8000-000000000005',
      workflowId: '00000000-0000-4000-8000-000000000006',
      twilioAuthToken: 'synthetic-twilio-secret',
    };
    const updated = { ...previous, assistantId: assistant.id, squadId: null, workflowId: null };
    vapiOperations.phoneNumbers.get.mockResolvedValueOnce(previous);
    vapiOperations.phoneNumbers.update.mockResolvedValueOnce(updated);
    vapiOperations.phoneNumbers.list.mockResolvedValueOnce([previous]).mockResolvedValueOnce([updated]);

    expect(await invoke('list_phone_numbers', {})).toEqual([expect.objectContaining({
      id: phoneNumber.id, squadId: previous.squadId, workflowId: previous.workflowId,
    })]);

    const result = await invoke('update_phone_number', { phoneNumberId: phoneNumber.id, assistantId: assistant.id });
    expect(vapiOperations.phoneNumbers.get).toHaveBeenLastCalledWith({ id: phoneNumber.id });
    expect(vapiOperations.assistants.get).toHaveBeenLastCalledWith({ id: assistant.id });
    expect(vapiOperations.phoneNumbers.update).toHaveBeenLastCalledWith({
      id: phoneNumber.id,
      body: { provider: 'twilio', assistantId: assistant.id, squadId: null, workflowId: null },
    });
    expect(result).toEqual({
      id: phoneNumber.id, name: phoneNumber.name, createdAt: timestamp, updatedAt: timestamp,
      phoneNumber: phoneNumber.number, status: phoneNumber.status, assistantId: assistant.id,
    });
    expect(await invoke('list_phone_numbers', {})).toEqual([result]);
  });

  test.each([
    { phoneNumberId: phoneNumber.id },
    { phoneNumberId: phoneNumber.id, assistantId: null },
    { phoneNumberId: 'not-an-id', assistantId: assistant.id },
    { phoneNumberId: phoneNumber.id, assistantId: assistant.id, number: '+15555550100' },
    { phoneNumberId: phoneNumber.id, assistantId: assistant.id, squadId: assistant.id },
  ])('update_phone_number rejects out-of-contract arguments without calling Vapi: %j', async (args) => {
    const { get, update } = vapiOperations.phoneNumbers;
    const reads = get.mock.calls.length;
    const writes = update.mock.calls.length;
    const result = await client.callTool({ name: 'update_phone_number', arguments: args });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toHaveProperty('validationError.code', 'INVALID_ARGUMENTS');
    expect(get).toHaveBeenCalledTimes(reads);
    expect(update).toHaveBeenCalledTimes(writes);
  });

  test('update_phone_number leaves the route alone when the assistant cannot be found', async () => {
    vapiOperations.assistants.get.mockRejectedValueOnce({ statusCode: 404 });
    const update = vapiOperations.phoneNumbers.update;
    const writes = update.mock.calls.length;
    const result = await client.callTool({
      name: 'update_phone_number', arguments: { phoneNumberId: phoneNumber.id, assistantId: assistant.id },
    });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toHaveProperty('error.code', 'HTTP_NOT_FOUND');
    expect(update).toHaveBeenCalledTimes(writes);
  });

  test('create_assistant preserves schema defaults and calls Vapi', async () => {
    const result = await invoke('create_assistant', {
      name: 'Compatibility Assistant',
    });

    expect(result.id).toBe(assistant.id);
    expect(vapiOperations.assistants.create).toHaveBeenLastCalledWith(
      {
        name: 'Compatibility Assistant',
        model: {
          provider: 'openai',
          model: 'gpt-4.1',
          messages: [{ role: 'system', content: 'You are a helpful assistant.' }],
        },
        voice: {
          provider: 'vapi',
          voiceId: 'Elliot',
        },
        transcriber: {
          provider: 'soniox',
        },
        firstMessage: 'Hello, how can I help you today?',
      }
    );
  });

  test('create_assistant accepts a JSON-string LLM and an explicit first message mode', async () => {
    await invoke('create_assistant', {
      name: 'JSON LLM Assistant',
      llm: JSON.stringify({ provider: 'openai', model: 'gpt-4o-mini' }),
      firstMessageMode: 'assistant-waits-for-user',
    });

    expect(vapiOperations.assistants.create).toHaveBeenLastCalledWith(
      expect.objectContaining({
        model: expect.objectContaining({ provider: 'openai', model: 'gpt-4o-mini' }),
        firstMessageMode: 'assistant-waits-for-user',
      })
    );
  });

  test.each([
    { provider: 'deepgram', model: 'nova-3', language: 'en' },
    { provider: 'deepgram', model: 'nova-3', numerals: true, keyterm: ['Vapi'] },
    { provider: 'deepgram', model: 'nova-3', numerals: false, keyterm: [] },
  ])('create_assistant forwards Deepgram settings: %j', async transcriber => {
    await invoke('create_assistant', { name: 'Deepgram settings', transcriber });
    expect(vapiOperations.assistants.create).toHaveBeenLastCalledWith(expect.objectContaining({ transcriber }));
  });

  test('copies saved vocabulary and prompt cache keys without exposing credentials', async () => {
    const model = { ...assistant.model, promptCacheKey: 'support', apiKey: 'private' };
    vapiOperations.assistants.get.mockResolvedValueOnce({ ...assistant, model });
    const details = await invoke('get_assistant', {
      id: assistant.id, fields: ['transcriber', 'model.promptCacheKey', 'model.apiKey'],
    });
    expect(details.model).toEqual({ promptCacheKey: 'support', apiKey: '[REDACTED]' });
    expect(details.transcriber).toEqual(assistant.transcriber);
    const llm = { provider: 'openai', model: 'gpt-4.1', promptCacheKey: details.model.promptCacheKey };
    await invoke('create_assistant', { name: 'Copy', llm, transcriber: details.transcriber });
    expect(vapiOperations.assistants.create).toHaveBeenLastCalledWith(expect.objectContaining({
      model: expect.objectContaining(llm), transcriber: assistant.transcriber,
    }));
  });

  test('only unmasks vocabulary and cache settings in their provider objects', () => {
    const terms = { keyterms: ['Vapi'], keywords: ['Soniox'], keytermsPrompt: ['Support'] };
    expect(redactCredentials({
      transcriber: { ...terms, apiKey: 'private' },
      headers: { keywords: 'private' },
      url: 'https://example.test/?promptCacheKey=private',
    })).toEqual({
      transcriber: { ...terms, apiKey: '[REDACTED]' },
      headers: { keywords: '[REDACTED]' },
      url: 'https://example.test/?promptCacheKey=[REDACTED]',
    });
  });

  test('custom LLMs only inherit stored headers on the same origin', async () => {
    const model = {
      provider: 'custom-llm' as const, model: 'test', url: 'https://one.example.test',
      headers: { 'X-Auth': 'private' },
    };
    const llm = { provider: model.provider, model: model.model, url: 'https://two.example.test' };
    const { get, update } = vapiOperations.assistants;
    const before = update.mock.calls.length;
    get.mockResolvedValueOnce({ ...assistant, model });
    const result = await client.callTool({ name: 'update_assistant', arguments: { id: assistant.id, llm } });
    expect(result.structuredContent).toHaveProperty('error.code', 'REPLACEMENT_CREDENTIALS_REQUIRED');
    expect(update.mock.calls).toHaveLength(before);

    for (const edit of [{ ...llm, url: model.url + '/new' }, { ...llm, headers: {} },
      { ...llm, headers: { 'X-New': 'replacement' } }]) {
      get.mockResolvedValueOnce({ ...assistant, model });
      await invoke('update_assistant', { id: assistant.id, llm: edit });
      expect(update).toHaveBeenLastCalledWith({ id: assistant.id, model: { ...model, ...edit } });
    }
  });

  const maskedServer = { url: 'https://provider.example.test', headers: { Authorization: '[REDACTED]' } };
  test.each([
    { llm: { provider: 'custom-llm', model: 'test', ...maskedServer } },
    { voice: { provider: 'custom-voice', server: maskedServer } },
    { transcriber: { provider: 'custom-transcriber', server: maskedServer } },
  ])('assistant writes reject copied credential placeholders: %j', async settings => {
    const { create, update } = vapiOperations.assistants;
    const counts = [create.mock.calls.length, update.mock.calls.length];
    for (const name of ['create_assistant', 'update_assistant']) {
      const target = name === 'create_assistant' ? { name: 'Copy' } : { id: assistant.id };
      const result = await client.callTool({ name, arguments: { ...target, ...settings } });
      expect(result.structuredContent).toHaveProperty('error.code', 'REPLACEMENT_CREDENTIALS_REQUIRED');
    }
    expect([create.mock.calls.length, update.mock.calls.length]).toEqual(counts);
  });

  test('switching models keeps the stored knowledge base', async () => {
    const knowledgeBase = { provider: 'custom-knowledge-base' as const, server: { url: 'https://kb.example.test' } };
    const model = { ...assistant.model, knowledgeBase };
    vapiOperations.assistants.get.mockResolvedValueOnce({ ...assistant, model });
    await invoke('update_assistant', { id: assistant.id, llm: { provider: 'openai', model: 'gpt-4.1' } });
    expect(vapiOperations.assistants.update).toHaveBeenLastCalledWith({
      id: assistant.id, model: expect.objectContaining({ knowledgeBase }),
    });
  });

  test('custom voices without an ID keep omitted settings and the summary ID fallback', async () => {
    const voice = { provider: 'custom-voice' as const, server: { url: 'https://provider.example.test' } };
    const stored = { ...assistant, voice: { ...voice, cachingEnabled: true } };
    vapiOperations.assistants.get.mockResolvedValueOnce(stored);
    const summary = await invoke('get_assistant', { id: assistant.id });
    expect(summary.voice).toEqual({ provider: voice.provider, voiceId: '' });
    vapiOperations.assistants.get.mockResolvedValueOnce(stored);
    const details = await invoke('get_assistant', { id: assistant.id, fields: ['voice'] });
    expect(details.voice).toEqual(stored.voice);
    vapiOperations.assistants.get.mockResolvedValueOnce(stored);
    await invoke('update_assistant', { id: assistant.id, voice });
    expect(vapiOperations.assistants.update).toHaveBeenLastCalledWith({ id: assistant.id, voice: stored.voice });
  });

  test('stringified transcribers get an object hint instead of empty choices', async () => {
    const result = await client.callTool({ name: 'create_assistant', arguments: {
      name: 'Test', transcriber: JSON.stringify({ provider: 'soniox' }),
    } });
    expect(result.structuredContent).toHaveProperty('validationError.issues.0.message', 'Expected object.');
  });

  test('uses a saved workflow and gives guidance for unsupported model fields', async () => {
    const llm = { provider: 'vapi', workflowId: assistant.id };
    await invoke('create_assistant', { name: 'Workflow', llm });
    expect(vapiOperations.assistants.create).toHaveBeenLastCalledWith(expect.objectContaining({
      model: expect.objectContaining(llm),
    }));
    const result = await client.callTool({ name: 'create_assistant', arguments: {
      name: 'Workflow', llm: { ...llm, workflow: {}, knowledgeBase: {} },
    } }) as CallToolResult;
    const text = (result.content[0] as { text: string }).text;
    expect(text).toContain('llm.workflowId');
    expect(text).toContain('dashboard or Assistant API');
  });

  test('create_assistant forwards provider settings', async () => {
    const llm = { provider: 'anthropic', model: 'claude-sonnet-5-5', temperature: 0.4, maxTokens: 400 };
    const voice = { provider: '11labs', voiceId: 'sarah', model: 'eleven_turbo_v2_5', speed: 1.1, stability: 0.5 };
    // The API saves the default Soniox transcriber with this model and language.
    const transcriber = { provider: 'soniox', model: 'stt-rt-v6', language: 'en' };
    await invoke('create_assistant', { name: 'Provider settings', llm, voice, transcriber });
    expect(vapiOperations.assistants.create).toHaveBeenLastCalledWith(expect.objectContaining({
      model: expect.objectContaining(llm), voice, transcriber,
    }));
  });

  test('create_assistant points model fields with their own inputs to those inputs', async () => {
    const calls = vapiOperations.assistants.create.mock.calls.length;
    const response = await client.callTool({ name: 'create_assistant', arguments: {
      name: 'Moved fields',
      llm: { provider: 'openai', model: 'gpt-4.1', messages: [{ role: 'system', content: 'Help' }], toolIds: ['x'] },
    } }) as CallToolResult;
    expect(response.isError).toBe(true);
    expect((response.content[0] as { text: string }).text).toContain('llm.messages: Put the system prompt in instructions instead.');
    expect((response.content[0] as { text: string }).text).toContain('llm.toolIds: Pass saved tool IDs in toolIds instead.');
    expect(vapiOperations.assistants.create).toHaveBeenCalledTimes(calls);
  });

  test('update_assistant applies LLM settings and keeps the stored prompt and tools', async () => {
    await invoke('update_assistant', { assistantId: assistant.id, llm: { provider: 'openai', model: 'gpt-4o', temperature: 0.7, maxTokens: 250 } });
    expect(vapiOperations.assistants.update).toHaveBeenLastCalledWith({
      id: assistant.id,
      model: { ...assistant.model, temperature: 0.7, maxTokens: 250 },
    });
  });

  test('update_assistant preserves stored transcriber settings and applies false and empty overrides', async () => {
    await invoke('update_assistant', {
      assistantId: assistant.id,
      transcriber: { provider: 'deepgram', model: 'nova-3', numerals: false, keyterm: [] },
    });
    expect(vapiOperations.assistants.update).toHaveBeenLastCalledWith({
      id: assistant.id,
      transcriber: { ...assistant.transcriber, numerals: false, keyterm: [] },
    });
    expect(assistant.transcriber).toEqual({
      provider: 'deepgram', model: 'nova-3', language: 'en', numerals: true, keyterm: ['Existing'], smartFormat: true,
    });
  });

  test('update_assistant carries Spanish to a new model when supplied explicitly', async () => {
    vapiOperations.assistants.get.mockResolvedValueOnce({
      ...assistant,
      transcriber: { provider: 'deepgram', model: 'nova-2', language: 'es' },
    });
    const transcriber = { provider: 'deepgram', model: 'nova-3', language: 'es' };
    await invoke('update_assistant', { assistantId: assistant.id, transcriber });
    expect(vapiOperations.assistants.update).toHaveBeenLastCalledWith({ id: assistant.id, transcriber });
  });

  test.each([
    { provider: 'deepgram', model: 'nova-2' },
    { provider: 'deepgram', model: 'nova-3-general' },
    { provider: 'openai', model: 'gpt-4o-transcribe' },
    { provider: 'deepgram', model: 'nova-3-general', keyterm: ['Keep explicitly'] },
  ])('update_assistant replaces only the transcriber on a switch to %j', async transcriber => {
    await invoke('update_assistant', { assistantId: assistant.id, transcriber });
    expect(vapiOperations.assistants.update).toHaveBeenLastCalledWith({ id: assistant.id, transcriber });
  });

  test('update_assistant preserves the stored transcriber model when omitted', async () => {
    await invoke('update_assistant', {
      assistantId: assistant.id,
      transcriber: { provider: 'deepgram', language: 'fr' },
    });
    expect(vapiOperations.assistants.update).toHaveBeenLastCalledWith({
      id: assistant.id, transcriber: { ...assistant.transcriber, language: 'fr' },
    });
  });

  test('invalid Deepgram fields are rejected before calling Vapi', async () => {
    const callsBefore = vapiOperations.assistants.update.mock.calls.length;
    const response = await client.callTool({
      name: 'update_assistant',
      arguments: { assistantId: assistant.id, transcriber: { provider: 'deepgram', numerals: 'true' } },
    });
    expect(response.isError).toBe(true);
    expect(vapiOperations.assistants.update).toHaveBeenCalledTimes(callsBefore);
  });

  test('create_tool forwards API payloads without MCP defaults', async () => {
    const input = { type: 'apiRequest', method: 'GET', url: 'https://example.test/weather', body: { type: 'object', properties: { city: { type: 'string' } } } };
    await invoke('create_tool', input);
    expect(vapiOperations.tools.create).toHaveBeenLastCalledWith(input);
  });

  test('update_assistant preserves the identifier and update payload', async () => {
    const result = await invoke('update_assistant', {
      assistantId: assistant.id,
      name: 'Updated Assistant',
    });

    expect(result.id).toBe(assistant.id);
    expect(vapiOperations.assistants.update).toHaveBeenLastCalledWith({
      id: assistant.id,
      name: 'Updated Assistant',
    });
  });

  test('update_assistant with only toolIds keeps the existing model', async () => {
    await invoke('update_assistant', {
      assistantId: assistant.id,
      toolIds: ['00000000-0000-4000-8000-000000000005'],
    });

    expect(vapiOperations.assistants.update).toHaveBeenLastCalledWith({
      id: assistant.id,
      model: {
        provider: 'openai',
        model: 'gpt-4o',
        toolIds: ['00000000-0000-4000-8000-000000000005'],
        temperature: 0.3,
        messages: [{ role: 'system', content: 'Existing prompt' }],
      },
    });
  });

  test('update_assistant with only instructions replaces just the system prompt', async () => {
    await invoke('update_assistant', {
      assistantId: assistant.id,
      instructions: 'New prompt',
    });

    expect(vapiOperations.assistants.update).toHaveBeenLastCalledWith({
      id: assistant.id,
      model: {
        provider: 'openai',
        model: 'gpt-4o',
        toolIds: ['00000000-0000-4000-8000-000000000004'],
        temperature: 0.3,
        messages: [{ role: 'system', content: 'New prompt' }],
      },
    });
  });

  test.each([
    { provider: 'anthropic', model: 'claude-3-5-haiku-20241022' },
    { provider: 'openai', model: 'gpt-4o-2024-11-20' },
  ])('update_assistant replaces LLM settings and preserves messages and tools when switching to %j', async llm => {
    const messages = [...assistant.model.messages, { role: 'user' as const, content: 'Hello' }];
    const tools = [{ type: 'endCall' as const }];
    const toolIds = assistant.model.toolIds;
    const toolRefs = [{ toolId: '00000000-0000-4000-8000-000000000005', version: 'v2' }];
    vapiOperations.assistants.get.mockResolvedValueOnce({
      ...assistant,
      model: { ...assistant.model, messages, tools, toolRefs },
    });

    await invoke('update_assistant', { assistantId: assistant.id, llm });
    expect(vapiOperations.assistants.update).toHaveBeenLastCalledWith({
      id: assistant.id,
      model: { ...llm, messages, tools, toolIds, toolRefs },
    });
  });

  test('update_assistant preserves tuning for the same LLM identity', async () => {
    await invoke('update_assistant', {
      assistantId: assistant.id,
      llm: { provider: assistant.model.provider, model: assistant.model.model },
    });
    expect(vapiOperations.assistants.update).toHaveBeenLastCalledWith({
      id: assistant.id, model: assistant.model,
    });
  });

  test('update_assistant preserves the stored LLM model and version when the model is optional and omitted', async () => {
    const model = { ...assistant.model, provider: 'vapi', version: '1' } satisfies NonNullable<Assistant['model']>;
    vapiOperations.assistants.get.mockResolvedValueOnce({ ...assistant, model });
    await invoke('update_assistant', { assistantId: assistant.id, llm: { provider: 'vapi' } });
    expect(vapiOperations.assistants.update).toHaveBeenLastCalledWith({ id: assistant.id, model });
  });

  describe('update_assistant voice configuration', () => {
    const storedVoice = {
      ...assistant.voice,
      pronunciationDictionaryLocators: [{ pronunciationDictionaryId: 'dictionary-id' }],
    };

    test.each([
      { provider: '11labs', voiceId: 'sarah' },
      assistant.voice,
    ])('preserves voice settings for the same identity with %j', async voice => {
      vapiOperations.assistants.get.mockResolvedValueOnce({ ...assistant, voice: storedVoice });

      await invoke('update_assistant', { assistantId: assistant.id, voice });
      expect(vapiOperations.assistants.update).toHaveBeenLastCalledWith({
        id: assistant.id, voice: storedVoice,
      });
    });

    test.each([
      { provider: 'vapi', voiceId: 'Elliot' },
      { provider: '11labs', voiceId: 'andrea' },
      { ...assistant.voice, model: 'eleven_flash_v2_5' },
    ])('replaces only the voice configuration on a switch to %j', async voice => {
      vapiOperations.assistants.get.mockResolvedValueOnce({ ...assistant, voice: storedVoice });

      await invoke('update_assistant', { assistantId: assistant.id, voice });
      expect(vapiOperations.assistants.update).toHaveBeenLastCalledWith({
        id: assistant.id, voice,
      });
    });
  });

  test('create_call preserves the outbound-call payload passed to Vapi', async () => {
    const result = await invoke('create_call', {
      assistantId: assistant.id,
      phoneNumberId: phoneNumber.id,
      customer: { number: '+15555550100' },
    });

    expect(result.id).toBe(call.id);
    expect(vapiOperations.calls.create).toHaveBeenLastCalledWith({
      assistantId: assistant.id,
      phoneNumberId: phoneNumber.id,
      customer: { number: '+15555550100' },
    }, { maxRetries: 0 });
  });

  test('create_tool preserves an API request tool payload', async () => {
    const result = await invoke('create_tool', {
      type: 'apiRequest',
      name: 'compatibility_tool',
      description: 'Compatibility tool',
      url: 'https://example.test/tools',
      method: 'GET',
    });

    expect(result.id).toBe(tool.id);
    expect(vapiOperations.tools.create).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: 'apiRequest',
        url: 'https://example.test/tools',
        method: 'GET',
      })
    );
  });

  test('update_tool preserves the identifier and update payload', async () => {
    const result = await invoke('update_tool', {
      id: tool.id,
      function: { name: 'updated_compatibility_tool' },
    });

    expect(result.id).toBe(tool.id);
    expect(vapiOperations.tools.update).toHaveBeenLastCalledWith({
      id: tool.id,
      body: {
        function: { ...tool.function, name: 'updated_compatibility_tool' },
      },
    });
  });

  test('update_tool with only a description keeps the function name', async () => {
    await invoke('update_tool', {
      id: tool.id,
      function: { description: 'Updated description' },
    });

    expect(vapiOperations.tools.get).toHaveBeenLastCalledWith({ id: tool.id });
    expect(vapiOperations.tools.update).toHaveBeenLastCalledWith({
      id: tool.id,
      body: {
        function: { ...tool.function, description: 'Updated description' },
      },
    });
  });

  test('update_tool with new parameters keeps the existing server headers', async () => {
    await invoke('update_tool', {
      id: tool.id,
      function: { parameters: { type: 'object', properties: { a: { type: 'string' } } } },
      server: { url: 'https://example.test/v2' },
    });

    expect(vapiOperations.tools.update).toHaveBeenLastCalledWith({
      id: tool.id,
      body: {
        function: {
          ...tool.function,
          parameters: { type: 'object', properties: { a: { type: 'string' } } },
        },
        server: { ...tool.server, url: 'https://example.test/v2' },
      },
    });
  });

  test('get_tool redacts credentials at the MCP result boundary without changing source data', async () => {
    const secret = 'synthetic-vapi-secret';
    const sourceTool = {
      ...tool,
      function: {
        ...tool.function,
        parameters: {
          properties: {
            password: { type: 'string', description: 'Tool input label' },
          },
        },
      },
      server: {
        url: 'https://user:pass@example.test/tools?access_token=query-secret&region=us',
        headers: {
          Authorization: `Bearer ${secret}`,
          'X-Vapi-Secret': secret,
          'X-Region': 'private-region-value',
          'X-Auth-Token': secret,
          'X-Access-Token': secret,
          'X-API-Token': secret,
          'X-Webhook-Secret': secret,
          'X-Client-Secret': secret,
          'Ocp-Apim-Subscription-Key': secret,
          'Content-Type': 'application/json',
        },
      },
    };
    vapiOperations.tools.get.mockResolvedValueOnce(sourceTool as any);

    const response = await client.callTool({
      name: 'get_tool',
      arguments: { toolId: tool.id },
    });
    const serialized = JSON.stringify(response);

    expect(response.isError).not.toBe(true);
    expect(serialized).not.toContain(secret);
    expect(serialized).not.toContain('user:pass');
    expect(serialized).not.toContain('query-secret');
    expect(serialized).toContain('[REDACTED]');
    expect(serialized).toContain('X-Region');
    expect(serialized).not.toContain('private-region-value');
    expect(serialized).toContain('application/json');
    expect(serialized).toContain('password');
    expect(serialized).toContain('Tool input label');
    expect(sourceTool.server.headers.Authorization).toBe(`Bearer ${secret}`);
  });

  test('list_tools redacts the same fields in text and structured MCP results', async () => {
    const secret = 'synthetic-list-secret';
    vapiOperations.tools.list.mockResolvedValueOnce([{
      ...tool,
      server: {
        url: 'https://example.test/tools?a%70i_key=list-query-secret&API_KEY=list-query-secret&region=us',
        headers: { Authorization: `Bearer ${secret}`, 'X-Region': 'private-region-value', Accept: 'application/json' },
      },
    }] as any);

    const response = await client.callTool({ name: 'list_tools', arguments: {} });
    const serialized = JSON.stringify(response);

    expect(serialized).not.toContain(secret);
    expect(serialized).not.toContain('list-query-secret');
    expect(serialized).toContain('[REDACTED]');
    expect(serialized).toContain('X-Region');
    expect(serialized).not.toContain('private-region-value');
    expect(serialized).toContain('application/json');
    expect(response.structuredContent).toBeDefined();
  });

  test('a redacted tool read does not turn placeholders into update credentials', async () => {
    const secret = 'update-preserves-synthetic-secret';
    const sourceTool = {
      ...tool,
      server: {
        url: 'https://example.test/tools',
        headers: { Authorization: `Bearer ${secret}` },
      },
    };
    vapiOperations.tools.get
      .mockResolvedValueOnce(sourceTool as any)
      .mockResolvedValueOnce(sourceTool as any);
    await client.callTool({ name: 'get_tool', arguments: { toolId: tool.id } });
    await client.callTool({
      name: 'update_tool',
      arguments: { id: tool.id, server: { url: 'https://example.test/new' } },
    });

    expect(vapiOperations.tools.update).toHaveBeenLastCalledWith({
      id: tool.id,
      body: {
        server: { ...sourceTool.server, url: 'https://example.test/new' },
      },
    });
    expect(JSON.stringify(vapiOperations.tools.update.mock.lastCall)).not.toContain('[REDACTED]');
  });

  test.each([false, true])('a header edit preserves stored credentials (echoed marker: %s)', async (echoMarker) => {
    const storedHeaders = {
      Authorization: 'Bearer stored-secret',
      'X-Custom': 'another-stored-secret',
      Accept: 'application/json',
    };
    vapiOperations.tools.get.mockResolvedValueOnce({
      ...tool, server: { ...tool.server, headers: storedHeaders },
    });
    const description = 'The status message can literally say [REDACTED].';

    await client.callTool({ name: 'update_tool', arguments: {
      id: tool.id,
      function: { description },
      server: {
        url: tool.server.url,
        headers: {
          ...(echoMarker ? { authorization: '[REDACTED]' } : {}),
          'Content-Type': 'text/plain',
        },
      },
    } });

    expect(vapiOperations.tools.update).toHaveBeenLastCalledWith({
      id: tool.id,
      body: {
        function: { ...tool.function, description },
        server: {
          ...tool.server,
          headers: {
            [echoMarker ? 'authorization' : 'Authorization']: storedHeaders.Authorization,
            'X-Custom': storedHeaders['X-Custom'],
            'Content-Type': 'text/plain',
          },
        },
      },
    });
  });

  test('a passthrough server edit preserves stored credential headers', async () => {
    vapiOperations.tools.get.mockResolvedValueOnce({
      ...tool, server: { ...tool.server, headers: { 'X-Custom': 'stored-secret' } },
    });
    await client.callTool({ name: 'update_tool', arguments: {
      id: tool.id,
      server: { url: tool.server.url, timeoutSeconds: 15 },
    } });
    expect(vapiOperations.tools.update).toHaveBeenLastCalledWith({
      id: tool.id,
      body: { server: { url: tool.server.url, timeoutSeconds: 15, headers: { 'X-Custom': 'stored-secret' } } },
    });
  });

  test.each([
    { url: tool.server.url, headers: { 'X-New': '[REDACTED]' } },
    { url: 'https://example.test/tools?token=[REDACTED]' },
    { url: 'https://other.example.test/tools', headers: { Accept: 'application/json' } },
  ])('rejects unresolved placeholders and credential reuse across origins: %j', async (serverInput) => {
    vapiOperations.tools.get.mockResolvedValueOnce({
      ...tool, server: { ...tool.server, headers: { Authorization: 'Bearer stored-secret' } },
    });
    const beforeUpdate = vapiOperations.tools.update.mock.calls.length;
    const response = await client.callTool({ name: 'update_tool', arguments: {
      id: tool.id, server: serverInput,
    } });
    expect(response.isError).toBe(true);
    expect(response.structuredContent).toEqual({
      error: expect.objectContaining({
        code: 'REPLACEMENT_CREDENTIALS_REQUIRED',
        outcome: 'failed',
        recovery: expect.stringContaining('Supply replacement credentials'),
      }),
    });
    expect(JSON.stringify(response.content)).toContain('Supply replacement credentials');
    expect(vapiOperations.tools.update).toHaveBeenCalledTimes(beforeUpdate);
  });

  test('accepts a real replacement credential at a different origin', async () => {
    vapiOperations.tools.get.mockResolvedValueOnce({
      ...tool, server: { ...tool.server, headers: { authorization: 'Bearer stored-secret' } },
    });
    await client.callTool({ name: 'update_tool', arguments: {
      id: tool.id, server: { url: 'https://other.example.test/tools', headers: { Authorization: 'Bearer replacement-secret' } },
    } });
    expect(vapiOperations.tools.update).toHaveBeenLastCalledWith(expect.objectContaining({
      body: expect.objectContaining({ server: expect.objectContaining({ headers: { Authorization: 'Bearer replacement-secret' } }) }),
    }));
  });

  describe('tool server credential references', () => {
    const originalCredentialId = 'aa000000-0000-4000-8000-000000000001';
    const newCredentialId = 'aa000000-0000-4000-8000-000000000002';
    const crossOrigin = 'https://other.example.test/tools';

    beforeEach(() => {
      const server = { ...tool.server, credentialId: originalCredentialId, timeoutSeconds: 20 };
      vapiOperations.tools.get.mockResolvedValueOnce({ ...tool, server });
    });

    test.each([undefined, originalCredentialId.toUpperCase(), '[REDACTED]', ''])(
      'rejects cross-origin edits that lack a replacement credential (%s)',
      async credentialId => {
        const beforeUpdate = vapiOperations.tools.update.mock.calls.length;
        const result = await client.callTool({
          name: 'update_tool',
          arguments: { id: tool.id, server: { url: crossOrigin, credentialId } },
        });
        expect(result.isError).toBe(true);
        expect(result.structuredContent).toEqual({
          error: expect.objectContaining({ code: 'REPLACEMENT_CREDENTIALS_REQUIRED', outcome: 'failed' }),
        });
        expect(vapiOperations.tools.update).toHaveBeenCalledTimes(beforeUpdate);
      }
    );

    test.each([
      { url: 'https://example.test/other-path', actual: originalCredentialId },
      { url: crossOrigin, credentialId: newCredentialId, actual: newCredentialId },
      { url: crossOrigin, credentialId: null, actual: undefined },
    ])('writes only the intended server credential for %j', async ({ url, credentialId, actual }) => {
      const result = await client.callTool({
        name: 'update_tool',
        arguments: { id: tool.id, server: { url, credentialId } },
      });
      expect(result.isError).not.toBe(true);
      expect(vapiOperations.tools.update).toHaveBeenLastCalledWith({
        id: tool.id,
        body: { server: { ...tool.server, url, timeoutSeconds: 20, ...(actual ? { credentialId: actual } : {}) } },
      });
    });
  });

  test('a rejected update cannot echo a restored credential back to the agent', async () => {
    vapiOperations.tools.get.mockResolvedValueOnce({
      ...tool, server: { ...tool.server, headers: { Authorization: 'Bearer stored-bare-secret', 'X-Key': 'restored-key-value' } },
    });
    vapiOperations.tools.update.mockRejectedValueOnce(new VapiError({ statusCode: 400, body: { message: [
      'Header value stored-bare-secret is not allowed',
      'restored-key-value was rejected',
      'server.headers must contain at most 2 entries',
    ] } }));
    const response = await client.callTool({ name: 'update_tool', arguments: {
      id: tool.id, function: { parameters: tool.function.parameters }, server: { url: tool.server.url },
    } });

    expect(response.isError).toBe(true);
    expect(response.structuredContent).toEqual({ error: expect.objectContaining({ validationIssues: [
      { path: '$', message: 'Header value [REDACTED] is not allowed' },
      { path: '$', message: '[REDACTED] was rejected' },
      { path: 'server.headers', message: 'must contain at most 2 entries' },
    ] }) });
    expect(JSON.stringify(response)).not.toMatch(/stored-bare-secret|restored-key-value/);
  });

  test('upstream validation text hides known key formats and marks truncation', async () => {
    const longEnum = 'voice.voiceId must be one of the following values: ' + Array.from({ length: 80 }, (_, i) => `voice-${i}`).join(', ');
    vapiOperations.assistants.get.mockRejectedValueOnce(new VapiError({ statusCode: 422, body: { message: [
      'Provider rejected key sk-proj-abcdefghijklmnop1234',
      longEnum,
    ] } }));
    const response = await client.callTool({ name: 'get_assistant', arguments: { assistantId: assistant.id } });
    const issues = (response.structuredContent as { error: { validationIssues: Array<{ path: string; message: string }> } })
      .error.validationIssues;

    expect(issues[0]).toEqual({ path: '$', message: 'Provider rejected key [REDACTED]' });
    expect(issues[1].path).toBe('voice.voiceId');
    expect(issues[1].message).toMatch(/^must be one of the following values: voice-0, .*…$/);
    expect(('voice.voiceId ' + issues[1].message).length).toBe(300);
  });

  test('upstream error credentials are absent from MCP text and diagnostics', async () => {
    const secret = 'synthetic-error-secret';
    const error = new Error(
      `Request failed for https://user:pass@example.test/path?api_key=query-secret: Authorization: Bearer ${secret}; body {"client_secret":"${secret}"}\nCookie: session=cookie-one; auth=cookie-two`
    );
    vapiOperations.assistants.get.mockRejectedValueOnce(error);
    const diagnostic = jest.spyOn(console, 'error').mockImplementation(() => {});

    try {
      const response = await client.callTool({
        name: 'get_assistant',
        arguments: { assistantId: assistant.id },
      });
      const serialized = JSON.stringify(response);
      const logged = diagnostic.mock.calls.map(call => call.join(' ')).join(' ');

      expect(serialized).not.toContain(secret);
      expect(serialized).not.toContain('user:pass');
      expect(serialized).not.toContain('query-secret');
      expect(logged).not.toContain(secret);
      expect(logged).not.toContain('user:pass');
      expect(logged).not.toContain('query-secret');
      expect(serialized + logged).not.toContain('cookie-one');
      expect(serialized + logged).not.toContain('cookie-two');
      expect(response.isError).toBe(true);
      expect(logged).toContain('[REDACTED]');
    } finally {
      diagnostic.mockRestore();
    }
  });

  test.each(['create_assistant', 'update_assistant'])('%s rejects a long name before any API call', async name => {
    const createCalls = vapiOperations.assistants.create.mock.calls.length;
    const getCalls = vapiOperations.assistants.get.mock.calls.length;
    const updateCalls = vapiOperations.assistants.update.mock.calls.length;
    const response = await client.callTool({
      name,
      arguments: { name: 'x'.repeat(41), ...(name === 'update_assistant' ? { assistantId: assistant.id } : {}) },
    });
    expect(response.isError).toBe(true);
    expect(vapiOperations.assistants.create).toHaveBeenCalledTimes(createCalls);
    expect(vapiOperations.assistants.get).toHaveBeenCalledTimes(getCalls);
    expect(vapiOperations.assistants.update).toHaveBeenCalledTimes(updateCalls);
  });

  test('create_assistant accepts provider configurations without models', async () => {
    await invoke('create_assistant', {
      name: 'No invented models',
      voice: { provider: 'vapi', voiceId: 'Elliot' },
      transcriber: { provider: 'assembly-ai' },
    });
    expect(vapiOperations.assistants.create).toHaveBeenLastCalledWith(expect.objectContaining({
      voice: { provider: 'vapi', voiceId: 'Elliot' },
      transcriber: { provider: 'assembly-ai' },
    }));
  });

  test('update_assistant accepts provider configurations without models', async () => {
    vapiOperations.assistants.get.mockResolvedValueOnce({
      ...assistant,
      transcriber: { provider: 'deepgram', model: 'nova-3' },
    });
    await invoke('update_assistant', {
      assistantId: assistant.id,
      voice: { provider: 'vapi', voiceId: 'Elliot' },
      transcriber: { provider: 'assembly-ai' },
    });
    expect(vapiOperations.assistants.update).toHaveBeenLastCalledWith({
      id: assistant.id,
      voice: { provider: 'vapi', voiceId: 'Elliot' },
      transcriber: { provider: 'assembly-ai' },
    });
  });

  test('reads and verifies a prompt edit alongside saved settings and structured outputs', async () => {
    const followup = { role: 'assistant' as const, content: 'Welcome back' };
    const messages = [{ role: 'system' as const, content: 'Reply in one day.' }, followup];
    const settings = { temperature: 0, maxTokens: 320 };
    const artifactPlan = { structuredOutputIds: [tool.id] };
    const saved = { ...assistant, model: { ...assistant.model, ...settings, messages }, artifactPlan };
    const reads = { assistantId: assistant.id, fields: [
      'model.messages', 'model.temperature', 'model.maxTokens', 'artifactPlan.structuredOutputIds',
    ] };
    vapiOperations.assistants.get.mockResolvedValueOnce(saved);
    const before = await invoke('get_assistant', reads);
    expect(before).toEqual({ id: assistant.id, name: assistant.name, model: { ...settings, messages }, artifactPlan });

    const instructions = before.model.messages[0].content.replace('one day', 'two days');
    vapiOperations.assistants.get.mockResolvedValueOnce(saved);
    await invoke('update_assistant', { assistantId: assistant.id, instructions });
    const [patch] = vapiOperations.assistants.update.mock.lastCall!;
    vapiOperations.assistants.get.mockResolvedValueOnce({ ...saved, ...patch });
    const after = await invoke('get_assistant', reads);
    expect(after).toEqual({
      ...before,
      model: { ...settings, messages: [{ role: 'system', content: 'Reply in two days.' }, followup] },
    });
  });

  test.each([['model.apiKey', '/model/maxTokens', 'voice.language'], ['*']])(
    'keeps saved model secrets masked for field selection starting with %s', async (...fields: string[]) => {
      const saved = { ...assistant, model: { ...assistant.model, apiKey: 'synthetic-secret', maxTokens: 400 } };
      vapiOperations.assistants.get.mockResolvedValueOnce(saved);
      const result = await invoke('get_assistant', { assistantId: assistant.id, fields });
      expect(result.model).toMatchObject({ maxTokens: 400, apiKey: '[REDACTED]' });
      expect(JSON.stringify(result)).not.toContain('synthetic-secret');
      if (fields.includes('voice.language')) expect(result._mcp.unavailableFields).toEqual(['voice.language']);
    }
  );

  test('returns an entire selected assistant prompt', async () => {
    const model = { ...assistant.model, messages: [{ role: 'system' as const, content: 'x'.repeat(17_000) }] };
    vapiOperations.assistants.get.mockResolvedValueOnce({ ...assistant, model });
    const result = await invoke('get_assistant', { assistantId: assistant.id, fields: ['model.messages'] });
    expect(result).toEqual({ id: assistant.id, name: assistant.name, model: { messages: model.messages } });
  });

  test('get_assistant returns absent models without inventing values', async () => {
    vapiOperations.assistants.get.mockResolvedValueOnce({
      ...assistant,
      voice: { provider: 'vapi', voiceId: 'Elliot' },
      transcriber: { provider: 'assembly-ai' },
    });
    const result = await invoke('get_assistant', { assistantId: assistant.id });
    expect(result.voice).toEqual({ provider: 'vapi', voiceId: 'Elliot' });
    expect(result.transcriber).toEqual({ provider: 'assembly-ai' });
  });

  test('rejects invalid tool input before calling Vapi', async () => {
    const callsBefore = vapiOperations.assistants.create.mock.calls.length;

    const response = await client.callTool({
      name: 'create_assistant',
      arguments: {},
    });

    expect(response.isError).toBe(true);
    expect(response.content).toEqual([
      expect.objectContaining({
        type: 'text',
        text: expect.stringContaining('Input validation error'),
      }),
    ]);
    expect(vapiOperations.assistants.create).toHaveBeenCalledTimes(callsBefore);
  });

  test('returns explicit error semantics when Vapi rejects an operation', async () => {
    vapiOperations.calls.list.mockRejectedValueOnce(
      new Error('simulated Vapi failure') as never
    );

    const response = await client.callTool({
      name: 'list_calls',
      arguments: {},
    });

    expect(response.isError).toBe(true);
    expect(response.structuredContent).toEqual({
      error: expect.objectContaining({
        source: 'unknown',
        code: 'EXECUTION_FAILED',
        tool: 'list_calls',
        outcome: 'failed',
      }),
    });
  });

  test('read_vapi searches names and returns one schema with its references', async () => {
    const found = await invoke('read_vapi', { mode: 'search_api_schema', query: 'transfer' });
    expect(found).toEqual({
      mode: 'search_api_schema',
      status: 'found',
      matches: [
        'CreateTransferCallToolDTO',
        'TransferFallbackPlan',
        'TransferPlan',
      ],
      total: 3,
    });

    const result = await invoke('read_vapi', { mode: 'get_api_schema', name: 'TransferPlan' });
    expect(result).toEqual({
      mode: 'get_api_schema',
      status: 'found',
      name: 'TransferPlan',
      schema: apiSpec.components.schemas.TransferPlan,
      referencedSchemas: ['TransferFallbackPlan'],
    });

    expect(vapiOperations.fetch).toHaveBeenCalledTimes(1);
    expect(vapiOperations.fetch).toHaveBeenCalledWith(
      'https://api.vapi.ai/api-json'
    );
  });

  test('read_vapi suggests similar names for an unknown schema', async () => {
    const result = await invoke('read_vapi', { mode: 'get_api_schema', name: 'Fallback' });

    expect(result).toMatchObject({
      status: 'no_evidence',
      similar: ['TransferFallbackPlan'],
      recovery: expect.stringContaining('search_api_schema'),
    });
  });

  test('create_tool sends API destinations and messages unchanged', async () => {
    const input = { type: 'transferCall', destinations: [{ type: 'number', number: '+15555550102', transferPlan: { mode: 'warm-transfer-say-summary' } }], messages: [{ type: 'request-start', content: 'Transferring you now' }] };
    await invoke('create_tool', input);
    expect(vapiOperations.tools.create).toHaveBeenLastCalledWith(input);
  });

  test('update_tool sends API rejectionPlan directly', async () => {
    await invoke('update_tool', { id: tool.id, rejectionPlan: { conditions: [] } });
    expect(vapiOperations.tools.update).toHaveBeenLastCalledWith({ id: tool.id, body: { rejectionPlan: { conditions: [] } } });
  });

});
