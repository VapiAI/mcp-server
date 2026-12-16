import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, jest, test } from '@jest/globals';
import { Ajv } from 'ajv';
import addFormats from 'ajv-formats';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { VapiClient } from '@vapi-ai/server-sdk';
import { registerAllTools } from '../tools/index.js';

const expectedCatalog = JSON.parse(
  readFileSync(new URL('./fixtures/tools-list.json', import.meta.url), 'utf8')
);

function compareStrings(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function sortObjectKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortObjectKeys);
  }

  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => compareStrings(left, right))
        .map(([key, nestedValue]) => [key, sortObjectKeys(nestedValue)])
    );
  }

  return value;
}

describe('MCP tools/list compatibility baseline', () => {
  test('returns the complete normalized public tool catalog without calling Vapi', async () => {
    const vapiOperations = {
      assistants: {
        list: jest.fn(() => {
          throw new Error('Unexpected assistants.list call');
        }),
        get: jest.fn(() => {
          throw new Error('Unexpected assistants.get call');
        }),
        create: jest.fn(() => {
          throw new Error('Unexpected assistants.create call');
        }),
        update: jest.fn(() => {
          throw new Error('Unexpected assistants.update call');
        }),
      },
      calls: {
        list: jest.fn(() => {
          throw new Error('Unexpected calls.list call');
        }),
        get: jest.fn(() => {
          throw new Error('Unexpected calls.get call');
        }),
        create: jest.fn(() => {
          throw new Error('Unexpected calls.create call');
        }),
      },
      phoneNumbers: {
        create: jest.fn(() => {
          throw new Error('Unexpected phoneNumbers.create call');
        }),
        list: jest.fn(() => {
          throw new Error('Unexpected phoneNumbers.list call');
        }),
        get: jest.fn(() => {
          throw new Error('Unexpected phoneNumbers.get call');
        }),
        update: jest.fn(() => {
          throw new Error('Unexpected phoneNumbers.update call');
        }),
      },
      tools: {
        list: jest.fn(() => {
          throw new Error('Unexpected tools.list call');
        }),
        get: jest.fn(() => {
          throw new Error('Unexpected tools.get call');
        }),
        create: jest.fn(() => {
          throw new Error('Unexpected tools.create call');
        }),
        update: jest.fn(() => {
          throw new Error('Unexpected tools.update call');
        }),
      },
    };
    const server = new McpServer({
      name: 'catalog-test-server',
      version: '0.0.0',
    });
    registerAllTools(server, vapiOperations as unknown as VapiClient);

    const client = new Client({
      name: 'catalog-test-client',
      version: '0.0.0',
    });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();

    await server.connect(serverTransport);
    await client.connect(clientTransport);

    try {
      expect(client.getServerCapabilities()?.tools?.listChanged).toBe(true);
      const response = await client.listTools();
      const currentTools = response.tools.filter(tool => !tool._meta?.['ai.vapi/deprecated']);
      expect(Buffer.byteLength(JSON.stringify({ ...response, tools: currentTools }), 'utf8')).toBeLessThanOrEqual(64 * 1024);
      expect(Buffer.byteLength(JSON.stringify(response), 'utf8')).toBeLessThanOrEqual(68 * 1024);
      const normalizedCatalog = response.tools
        .map(({ name, description, inputSchema }) => ({
          name,
          description,
          inputSchema: sortObjectKeys(inputSchema),
        }))
        .sort(({ name: left }, { name: right }) =>
          compareStrings(left, right)
        );

      expect(normalizedCatalog).toHaveLength(32);
      // scripts/refresh-schemas.mjs regenerates the fixture after a schema refresh.
      if (process.env.UPDATE_TOOLS_LIST_FIXTURE === '1') {
        writeFileSync(new URL('./fixtures/tools-list.json', import.meta.url), `${JSON.stringify(normalizedCatalog, null, 2)}\n`);
      } else {
        expect(normalizedCatalog).toEqual(expectedCatalog);
      }

      // Check the advertised schema contract. Serialized size alone does not
      // establish description quality or agent task performance.
      for (const name of ['create_assistant', 'update_assistant']) {
        const tool = response.tools.find(tool => tool.name === name)!;
        // Provider unions list their providers and shared settings, and point
        // to the provider catalog in read_vapi.
        const { voice, transcriber } = tool.inputSchema.properties as Record<string, { properties: Record<string, { type?: string; enum?: string[] }>; description: string; additionalProperties: boolean }>;
        expect(voice.properties.provider.enum).toEqual(expect.arrayContaining(['11labs', 'vapi']));
        expect(voice.properties).toMatchObject({ voiceId: { type: 'string' }, model: { type: 'string' } });
        expect(transcriber.properties.provider.enum).toEqual(expect.arrayContaining(['deepgram', 'soniox']));
        expect(transcriber.properties).toMatchObject({ model: { type: 'string' }, language: { type: 'string' } });
        for (const field of [voice, transcriber]) {
          expect(field.additionalProperties).toBe(true);
          expect(field.description).toContain(`"tool":"${name}"`);
        }
        expect(transcriber.description).toContain('search_api_schema');
      }
      expect(JSON.stringify(response.tools)).not.toMatch(/"(?:definitions|\$defs|\$ref)":/);

      // Directory review requires a title and readOnlyHint on every tool, and
      // destructiveHint on tools that change data.
      for (const { name, annotations } of response.tools) {
        const readOnly = /^(list|get|read|ask|search|load)_/.test(name);
        expect({ name, annotations }).toEqual({
          name,
          annotations: expect.objectContaining({
            title: expect.any(String),
            readOnlyHint: readOnly,
            destructiveHint: name.startsWith('update_') || name === 'run_simulations',
            openWorldHint: expect.any(Boolean),
          }),
        });
      }
      expect(response.tools.find(tool => tool.name === 'run_simulations')!.annotations).toMatchObject({
        openWorldHint: true, idempotentHint: false,
      });
      expect(response.tools.find(tool => tool.name === 'create_call')!.annotations?.openWorldHint).toBe(true);
      expect(response.tools.find(tool => tool.name === 'create_phone_number')!.annotations).toMatchObject({
        readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true,
      });
      const toolsRequiringUserInteraction = response.tools
        .filter(tool => tool._meta?.['anthropic/requiresUserInteraction'] === true)
        .map(tool => tool.name);
      expect(toolsRequiringUserInteraction).toEqual(['create_call', 'update_phone_number']);

      // Compact discovery remains usable JSON Schema, but is intentionally
      // broader than the full validator used by the execution boundary.
      const ajv = new Ajv({ strict: false });
      addFormats.default(ajv);
      const id = '00000000-0000-4000-8000-000000000001';
      const validArguments: Record<string, object> = {
        create_assistant: { name: 'Catalog contract' }, update_assistant: { id },
        get_assistant: { id }, get_call: { id },
        get_phone_number: { id }, get_tool: { id },
        create_phone_number: { numberDesiredAreaCode: '415', assistantId: id },
        update_phone_number: { id, assistantId: id },
        create_call: {}, create_tool: { type: 'apiRequest', method: 'GET', url: 'https://example.test' },
        update_tool: { id },
        read_vapi: { mode: 'search_docs', query: 'How do assistant hooks work?' },
        ask_vapi_docs: { question: 'How do assistant hooks work?' },
        load_skill: { name: 'create-assistant' },
        create_simulation: { scenarioId: id, personalityId: id },
        create_simulation_personality: { name: 'Tester', assistant: {} },
        create_simulation_scenario: { name: 'Test', instructions: 'Ask for help', evaluations: [] },
        create_simulation_suite: { name: 'Suite', simulationIds: [id] },
        get_simulation_run: { id }, get_simulation_run_item: { runId: id, id },
        run_simulations: { assistantId: id, simulationIds: [id] },
      };
      for (const tool of response.tools) {
        expect({ name: tool.name, valid: ajv.compile(tool.inputSchema)(validArguments[tool.name] ?? {}) }).toEqual({ name: tool.name, valid: true });
      }
      const createTool = ajv.compile(response.tools.find(tool => tool.name === 'create_tool')!.inputSchema);
      expect(createTool({ type: 'apiRequest' })).toBe(false);
      expect(createTool({ type: 'function', function: { name: 'weather' } })).toBe(true);
      expect(createTool({ type: 'function', description: '' })).toBe(true);

      const invocationCount = Object.values(vapiOperations).reduce(
        (total, operations) =>
          total +
          Object.values(operations).reduce(
            (groupTotal, operation) =>
              groupTotal + operation.mock.calls.length,
            0
          ),
        0
      );
      expect(invocationCount).toBe(0);
    } finally {
      await client.close();
      await server.close();
    }
  });
});

test('connected clients are notified when a registered tool schema changes', async () => {
  const server = new McpServer({ name: 'tool-change-test', version: '1' });
  const tool = server.registerTool('schema_probe', {
    inputSchema: { value: z.string().describe('Initial description') },
  }, async () => ({ content: [{ type: 'text', text: 'ok' }] }));
  const client = new Client({ name: 'tool-change-client', version: '1' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    expect(client.getServerCapabilities()?.tools?.listChanged).toBe(true);
    const initial = await client.listTools();
    expect(initial.tools[0].inputSchema.properties?.value).toEqual(expect.objectContaining({ description: 'Initial description' }));
    const notification = new Promise<void>(resolve => {
      client.setNotificationHandler(ToolListChangedNotificationSchema, () => resolve());
    });
    tool.update({ paramsSchema: { value: z.string().describe('Updated description') } });
    await notification;
    const updated = await client.listTools();
    expect(updated.tools[0].inputSchema.properties?.value).toEqual(expect.objectContaining({ description: 'Updated description' }));
  } finally {
    await client.close();
    await server.close();
  }
});
