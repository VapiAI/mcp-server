import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, jest, test } from '@jest/globals';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { VapiClient, VapiError, type Vapi } from '@vapi-ai/server-sdk';
import dotenv from 'dotenv';
import { createVapiClient } from '../client.js';
import { localApiBaseUrl } from '../local-oauth.js';
import { registerPhoneNumberTools } from '../tools/phone-number.js';
import { parseToolResponse } from '../utils/response.js';

dotenv.config();
jest.setTimeout(60_000);

const liveDescribe =
  process.env.RUN_VAPI_MUTATING_TESTS === '1' ? describe : describe.skip;

function testApiOrigin(): string {
  const origin = localApiBaseUrl({ VAPI_BASE_URL: process.env.VAPI_TEST_API_ORIGIN });
  if (!origin || new URL(origin).hostname.replace(/\.$/, '') === 'api.vapi.ai') {
    throw new Error('Set VAPI_TEST_API_ORIGIN to the origin of a dedicated test API.');
  }
  return origin;
}

const phoneRoutingTest = process.env.RUN_VAPI_MUTATING_TESTS === '1' &&
  process.env.RUN_VAPI_PHONE_ROUTING_TEST === '1' ? test : test.skip;

phoneRoutingTest('routes a test phone number from a squad to an assistant and restores it', async () => {
  const token = process.env.VAPI_TEST_TOKEN;
  const phoneNumberId = process.env.VAPI_TEST_PHONE_NUMBER_ID;
  const assistantId = process.env.VAPI_TEST_ASSISTANT_ID;
  if (!token || !phoneNumberId || !assistantId) {
    throw new Error('Set VAPI_TEST_TOKEN, VAPI_TEST_PHONE_NUMBER_ID and VAPI_TEST_ASSISTANT_ID.');
  }

  const vapi = new VapiClient({ token, baseUrl: testApiOrigin(), maxRetries: 0, timeoutInSeconds: 8 });
  const readRoute = () => vapi.phoneNumbers.get({ id: phoneNumberId }).catch((error: unknown) => {
    const status = error instanceof VapiError ? error.statusCode : undefined;
    throw new Error(`Could not read test fixture routing${status ? ` (HTTP ${status})` : ''}.`);
  });
  const original = await readRoute();
  if (!original?.provider || !original.squadId || original.assistantId || original.workflowId) {
    throw new Error('Use a dedicated test fixture routed only to a saved squad.');
  }

  const originalSquadId = original.squadId;
  const isOriginalRoute = (number: Vapi.GetPhoneNumbersResponse) =>
    number.squadId === originalSquadId && !number.assistantId && !number.workflowId;
  const server = new McpServer({ name: 'test-phone-routing', version: '1.0.0' });
  registerPhoneNumberTools(server, vapi);
  const client = new Client({ name: 'test-phone-routing-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    try {
      const result = await client.callTool({
        name: 'update_phone_number', arguments: { phoneNumberId, assistantId },
      });
      const updated = parseToolResponse(result);
      if (result.isError) {
        throw new Error(`Test routing update failed: ${String(updated?.error).replaceAll(token, '[REDACTED]')}`);
      }
      const persisted = await readRoute();
      for (const number of [updated, persisted]) {
        if (number?.id !== phoneNumberId || number.assistantId !== assistantId || number.squadId || number.workflowId) {
          throw new Error('The test update did not leave only the requested assistant route.');
        }
      }
    } finally {
      const current = await readRoute();
      if (!current || current.provider !== original.provider || current.workflowId ||
        (current.assistantId && current.assistantId !== assistantId) ||
        (current.squadId && current.squadId !== originalSquadId)) {
        throw new Error('Test fixture routing changed unexpectedly. Check the fixture before restoring its route.');
      }
      if (!isOriginalRoute(current)) {
        const clearedAssistant = { assistantId: null } as unknown as Pick<Vapi.UpdatePhoneNumbersRequestBody, 'assistantId'>;
        const body = { provider: original.provider, squadId: originalSquadId, ...clearedAssistant };
        await vapi.phoneNumbers.update({ id: phoneNumberId, body }).catch(() => {
          throw new Error('Failed to restore the original squad on the test fixture. Check its routing.');
        });
      }
      const restored = await readRoute();
      if (!restored || !isOriginalRoute(restored)) {
        throw new Error('Could not verify restoration of the original test squad route.');
      }
    }
  } finally {
    await client.close();
    await server.close();
  }
});

const provisionTest = process.env.RUN_VAPI_MUTATING_TESTS === '1' &&
  process.env.RUN_VAPI_PHONE_NUMBER_TESTS === '1' ? test : test.skip;

provisionTest('provisions and reads back a test Vapi phone number', async () => {
  const token = process.env.VAPI_TEST_TOKEN;
  const assistantId = process.env.VAPI_TEST_ASSISTANT_ID;
  const numberDesiredAreaCode = process.env.VAPI_TEST_PHONE_NUMBER_AREA_CODE;
  if (!token || !assistantId || !numberDesiredAreaCode) {
    throw new Error('Set VAPI_TEST_TOKEN, VAPI_TEST_ASSISTANT_ID and VAPI_TEST_PHONE_NUMBER_AREA_CODE.');
  }

  const vapi = new VapiClient({ token, baseUrl: testApiOrigin() });
  const server = new McpServer({ name: 'phone-provisioning-test-server', version: '1.0.0' });
  registerPhoneNumberTools(server, vapi);
  const client = new Client({ name: 'phone-provisioning-test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  let createdId: string | undefined;

  const invoke = async (name: string, args: Record<string, unknown> = {}) => {
    const result = parseToolResponse(await client.callTool({ name, arguments: args }));
    if (result?.error) throw new Error(String(result.error).replaceAll(token, '[REDACTED]'));
    return result;
  };

  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const before = await invoke('list_phone_numbers');
    const created = await invoke('create_phone_number', { assistantId, numberDesiredAreaCode });
    expect(typeof created.id).toBe('string');
    expect(before).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: created.id })]));
    createdId = created.id;
    expect(created).toMatchObject({ provider: 'vapi', assistantId, phoneNumber: expect.stringMatching(/^\+1\d{10}$/) });
    const route = { id: createdId, assistantId, phoneNumber: created.phoneNumber };
    expect(await invoke('list_phone_numbers')).toEqual(expect.arrayContaining([expect.objectContaining(route)]));
    expect(await invoke('get_phone_number', { phoneNumberId: createdId })).toMatchObject(route);
  } finally {
    try {
      if (createdId) {
        await vapi.phoneNumbers.delete({ id: createdId }, { maxRetries: 0 }).catch(() => {
          throw new Error(`Could not release the test number ${createdId}. Check test inventory.`);
        });
      }
    } finally {
      await client.close();
      await server.close();
    }
  }
});

liveDescribe('live Vapi create/update compatibility', () => {
  let client: Client | undefined;

  beforeAll(async () => {
    if (!process.env.VAPI_TOKEN) {
      throw new Error('VAPI_TOKEN is required for mutating live tests');
    }

    client = new Client({
      name: 'vapi-mutating-compat-client',
      version: '1.0.0',
    });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [join(process.cwd(), 'dist', 'index.js')],
      env: {
        ...process.env,
        VAPI_TOKEN: process.env.VAPI_TOKEN,
      },
    });
    await client.connect(transport);
  });

  afterAll(async () => {
    await client?.close();
  });

  async function invoke(name: string, args: Record<string, unknown>) {
    const response = await client!.callTool({ name, arguments: args });
    const parsed = parseToolResponse(response);
    if (parsed?.error) {
      const diagnostic = safeDiagnostic(parsed.error);
      throw new Error(`Live Vapi operation failed: ${name}: ${diagnostic}`);
    }
    return parsed;
  }

  function safeDiagnostic(error: unknown): string {
    const diagnostic =
      error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    const token = process.env.VAPI_TOKEN;
    return token ? diagnostic.replaceAll(token, '[REDACTED]') : diagnostic;
  }

  test('creates, retrieves, updates, and deletes disposable resources', async () => {
    const marker = `mcpcompat${Date.now().toString(36)}${randomUUID()
      .replaceAll('-', '')
      .slice(0, 8)}`;
    const createdAssistantName = `${marker}-a-created`;
    const updatedAssistantName = `${marker}-a-updated`;
    const createdToolName = `${marker}_t_created`;
    const updatedToolName = `${marker}_t_updated`;
    const expectedAssistantNames = new Set([
      createdAssistantName,
      updatedAssistantName,
    ]);
    const expectedToolNames = new Set([createdToolName, updatedToolName]);
    const discoveryWindowStart = new Date(
      Date.now() - 5 * 60 * 1000
    ).toISOString();
    const cleanupClient = createVapiClient(process.env.VAPI_TOKEN!);
    let assistantId: string | undefined;
    let toolId: string | undefined;
    let testFailure: unknown;

    try {
      const createdAssistant = await invoke('create_assistant', {
        name: createdAssistantName,
      });
      assistantId = createdAssistant.id;
      expect(typeof assistantId).toBe('string');
      expect(createdAssistant.name).toBe(createdAssistantName);

      const retrievedAssistant = await invoke('get_assistant', {
        assistantId,
      });
      expect(retrievedAssistant.id).toBe(assistantId);
      expect(retrievedAssistant.name).toBe(createdAssistantName);

      const updatedAssistant = await invoke('update_assistant', {
        assistantId,
        name: updatedAssistantName,
      });
      expect(updatedAssistant.id).toBe(assistantId);
      expect(updatedAssistant.name).toBe(updatedAssistantName);

      const persistedAssistant = await invoke('get_assistant', {
        assistantId,
      });
      expect(persistedAssistant.name).toBe(updatedAssistantName);

      // An instructions-only update must not drop the model's provider.
      const reinstructedAssistant = await invoke('update_assistant', {
        assistantId,
        instructions: 'Disposable compatibility test prompt',
      });
      expect(reinstructedAssistant.llm).toEqual(persistedAssistant.llm);

      const createdTool = await invoke('create_tool', {
        type: 'apiRequest',
        name: createdToolName,
        description: 'Disposable compatibility test tool',
        url: 'https://example.com/',
        method: 'GET',
      });
      toolId = createdTool.id;
      expect(typeof toolId).toBe('string');
      expect(createdTool.name).toBe(createdToolName);

      const retrievedTool = await invoke('get_tool', { toolId });
      expect(retrievedTool.id).toBe(toolId);
      expect(retrievedTool.name).toBe(createdToolName);

      const updatedTool = await invoke('update_tool', {
        id: toolId,
        name: updatedToolName,
        description: 'Updated disposable compatibility test tool',
      });
      expect(updatedTool.id).toBe(toolId);
      expect(updatedTool.name).toBe(updatedToolName);

      const persistedTool = await invoke('get_tool', { toolId });
      expect(persistedTool.name).toBe(updatedToolName);

      // A description-only update preserves the tool name.
      const redescribedTool = await invoke('update_tool', {
        id: toolId,
        description: 'Redescribed disposable compatibility test tool',
      });
      expect(redescribedTool.name).toBe(updatedToolName);
    } catch (error) {
      testFailure = error;
      throw error;
    } finally {
      const assistantIds = new Set<string>();
      const toolIds = new Set<string>();
      const cleanupErrors: unknown[] = [];

      if (assistantId) assistantIds.add(assistantId);
      if (toolId) toolIds.add(toolId);

      // A create request can succeed remotely even if its response cannot be
      // parsed or assigned. Discover only resources with this run's exact,
      // unique names so cleanup cannot affect unrelated organization data.
      const discoveryResults = await Promise.allSettled([
        Promise.resolve().then(() =>
          cleanupClient.assistants.list({
            limit: 100,
            createdAtGe: discoveryWindowStart,
          })
        ),
        Promise.resolve().then(() =>
          cleanupClient.tools.list({
            limit: 100,
            createdAtGe: discoveryWindowStart,
          })
        ),
      ]);

      const [assistantsResult, toolsResult] = discoveryResults;
      if (assistantsResult.status === 'fulfilled') {
        for (const assistant of assistantsResult.value) {
          if (
            assistant.id &&
            assistant.name &&
            expectedAssistantNames.has(assistant.name)
          ) {
            assistantIds.add(assistant.id);
          }
        }
      } else {
        cleanupErrors.push(assistantsResult.reason);
      }

      if (toolsResult.status === 'fulfilled') {
        for (const tool of toolsResult.value) {
          const name = 'function' in tool ? tool.function?.name : undefined;
          if (tool.id && name && expectedToolNames.has(name)) {
            toolIds.add(tool.id);
          }
        }
      } else {
        cleanupErrors.push(toolsResult.reason);
      }

      const cleanupOperations = [
        ...Array.from(toolIds, async (id) =>
          cleanupClient.tools.delete({ id })
        ),
        ...Array.from(assistantIds, async (id) =>
          cleanupClient.assistants.delete({ id })
        ),
      ];
      const cleanupResults = await Promise.allSettled(cleanupOperations);
      cleanupErrors.push(
        ...cleanupResults
          .filter(
            (result): result is PromiseRejectedResult =>
              result.status === 'rejected'
          )
          .map((result) => result.reason)
      );

      if (cleanupErrors.length > 0) {
        const recoveryMessage =
          `Cleanup incomplete for disposable Vapi live-test resources. ` +
          `Recovery marker: ${marker}. Search only for assistant names ` +
          `${[...expectedAssistantNames].join(', ')} and tool function names ` +
          `${[...expectedToolNames].join(', ')}. Cleanup diagnostics: ` +
          cleanupErrors.map(safeDiagnostic).join(' | ');

        if (testFailure !== undefined) {
          console.error(recoveryMessage);
        } else {
          throw new AggregateError(
            cleanupErrors.map((error) => new Error(safeDiagnostic(error))),
            recoveryMessage
          );
        }
      }
    }
  });
});
