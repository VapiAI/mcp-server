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

const CALL_HEALTH_TOOLS = [
  'get_call_goal_evaluation', 'get_call_health_issue', 'get_goal_performance', 'list_call_health_issues',
  'list_goal_calls', 'list_goals', 'update_call_health_issue',
];

async function withTools<T>(
  options: Parameters<typeof registerAllTools>[2],
  inspect: (tools: Awaited<ReturnType<Client['listTools']>>['tools'], fetch: jest.Mock) => T | Promise<T>
) {
  const fetch = jest.fn();
  const server = new McpServer({ name: 'call-health-catalog', version: '0.0.0' });
  registerAllTools(server, { fetch } as unknown as VapiClient, options);
  const client = new Client({ name: 'call-health-catalog-client', version: '0.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    return await inspect((await client.listTools()).tools, fetch);
  } finally {
    await client.close();
    await server.close();
  }
}

// The default catalogue's rules live in mcp-tools-list.test.ts, which stays
// unchanged. This covers the goal and Call Health tools on top of it.
describe('goal and Call Health tools/list', () => {
  test.each([
    [{ callHealth: true }, CALL_HEALTH_TOOLS],
    [{ goalWrites: true }, [...CALL_HEALTH_TOOLS, 'save_goal'].sort()],
  ])('%j adds exactly these tools', async (options, expected) => {
    await withTools(options, tools => {
      const defaultNames = new Set(defaultCatalog.map(tool => tool.name));
      expect(tools.filter(tool => !defaultNames.has(tool.name)).map(tool => tool.name).sort()).toEqual(expected);
    });
  });

  test('adds 8 tools to the default catalogue without calling Vapi', async () => {
    await withTools({ goalWrites: true, callHealth: true }, (tools, fetch) => {
      expect(tools).toHaveLength(defaultCatalog.length + 8);
      const defaultNames = new Set(defaultCatalog.map(tool => tool.name));
      expect(tools.filter(tool => defaultNames.has(tool.name)).map(tool => tool.name).sort())
        .toEqual([...defaultNames].sort());

      const added = tools.filter(tool => !defaultNames.has(tool.name));
      expect(added.map(({ name, description, inputSchema }) => ({ name, description, inputSchema: sortObjectKeys(inputSchema) }))
        .sort((left, right) => (left.name < right.name ? -1 : 1))).toEqual(callHealthCatalog);

      const writes = ['save_goal', 'update_call_health_issue'];
      for (const { name, annotations } of added) {
        expect({ name, annotations }).toEqual({ name, annotations: expect.objectContaining({
          title: expect.any(String),
          readOnlyHint: !writes.includes(name),
          destructiveHint: writes.includes(name),
          openWorldHint: false,
        }) });
      }
      // A save starts paid re-scoring, so Claude asks before each one.
      expect(tools.filter(tool => tool._meta?.['anthropic/requiresUserInteraction'] === true).map(tool => tool.name).sort())
        .toEqual(['create_call', 'save_goal', 'update_phone_number']);

      const ajv = new Ajv({ strict: false });
      addFormats.default(ajv);
      const id = '00000000-0000-4000-8000-000000000001';
      const validArguments: Record<string, object> = {
        list_goals: { assistantId: id },
        save_goal: { assistantId: id, succeedsWhen: 'The caller books an appointment.' },
        get_goal_performance: { assistantId: id },
        list_goal_calls: { assistantId: id, outcome: 'goal_not_met' },
        list_call_health_issues: { assistantId: id, status: 'active' },
        get_call_health_issue: { issueId: id },
        update_call_health_issue: { issueId: id, action: 'resolve', expectedRowVersion: 3 },
        get_call_goal_evaluation: { callId: id },
      };
      for (const tool of added) {
        expect({ name: tool.name, valid: ajv.compile(tool.inputSchema)(validArguments[tool.name]) })
          .toEqual({ name: tool.name, valid: true });
      }
      expect(fetch).not.toHaveBeenCalled();
    });
  });
});
