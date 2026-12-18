import { readFileSync } from 'node:fs';
import { describe, expect, jest, test } from '@jest/globals';
import { Ajv } from 'ajv';
import addFormats from 'ajv-formats';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { VapiClient } from '@vapi-ai/server-sdk';
import { registerAllTools } from '../tools/index.js';

const readFixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const defaultCatalog: Array<{ name: string }> = readFixture('tools-list.json');
const callHealthCatalog = readFixture('tools-list-call-health.json');

const sortObjectKeys = (value: unknown): unknown => Array.isArray(value)
  ? value.map(sortObjectKeys)
  : value !== null && typeof value === 'object'
    ? Object.fromEntries(Object.entries(value)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, nested]) => [key, sortObjectKeys(nested)]))
    : value;

// The default catalogue's rules live in mcp-tools-list.test.ts, which stays
// unchanged. This covers the callHealth tools on top of it.
describe('callHealth tools/list', () => {
  test('adds 10 tools to the default catalogue without calling Vapi', async () => {
    const fetch = jest.fn();
    const server = new McpServer({ name: 'call-health-catalog', version: '0.0.0' });
    registerAllTools(server, { fetch } as unknown as VapiClient, { callHealth: true });
    const client = new Client({ name: 'call-health-catalog-client', version: '0.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    try {
      const { tools } = await client.listTools();
      expect(tools).toHaveLength(defaultCatalog.length + 10);
      const defaultNames = new Set(defaultCatalog.map(tool => tool.name));
      expect(tools.filter(tool => defaultNames.has(tool.name)).map(tool => tool.name).sort())
        .toEqual([...defaultNames].sort());

      const added = tools.filter(tool => !defaultNames.has(tool.name));
      expect(added.map(({ name, description, inputSchema }) => ({ name, description, inputSchema: sortObjectKeys(inputSchema) }))
        .sort((left, right) => (left.name < right.name ? -1 : 1))).toEqual(callHealthCatalog);

      const writes = ['save_goal', 'update_call_health_issue', 'write_call_health_improvements'];
      for (const { name, annotations } of added) {
        expect({ name, annotations }).toEqual({ name, annotations: expect.objectContaining({
          title: expect.any(String),
          readOnlyHint: !writes.includes(name),
          destructiveHint: writes.includes(name),
          openWorldHint: false,
        }) });
      }
      // A save starts paid re-scoring and an improvement request a paid drafting run, so Claude asks before each one.
      expect(tools.filter(tool => tool._meta?.['anthropic/requiresUserInteraction'] === true).map(tool => tool.name).sort())
        .toEqual(['create_call', 'save_goal', 'update_phone_number', 'write_call_health_improvements']);
      // The improvement tools keep their concepts and write fields in the guide, not in tools/list.
      for (const name of ['read_call_health_improvements', 'write_call_health_improvements']) {
        expect(added.find(tool => tool.name === name)!.description!.length).toBeLessThanOrEqual(500);
      }

      const ajv = new Ajv({ strict: false });
      addFormats.default(ajv);
      const id = '00000000-0000-4000-8000-000000000001';
      const validArguments: Record<string, object> = {
        list_goals: { assistantId: id },
        save_goal: { assistantId: id, succeedsWhen: 'The caller books an appointment.' },
        get_goal_performance: { assistantId: id, id },
        list_goal_calls: { assistantId: id, outcome: 'goal_not_met' },
        list_call_health_issues: { assistantId: id, status: 'active' },
        get_call_health_issue: { id },
        update_call_health_issue: { id, action: 'resolve', expectedRowVersion: 3 },
        get_call_goal_evaluation: { id },
        read_call_health_improvements: { resource: 'improvements', id, version: 'v2' },
        write_call_health_improvements: { operation: 'create_configuration_lock', body: { lockedLever: 'model', lockOperator: 'unchanged' } },
      };
      for (const tool of added) {
        expect({ name: tool.name, valid: ajv.compile(tool.inputSchema)(validArguments[tool.name]) })
          .toEqual({ name: tool.name, valid: true });
      }
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      await client.close();
      await server.close();
    }
  });
});
