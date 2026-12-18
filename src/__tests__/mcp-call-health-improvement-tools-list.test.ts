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
const callHealthCatalog: Array<{ name: string }> = readFixture('tools-list-call-health.json');
const improvementCatalog = readFixture('tools-list-call-health-improvements.json');

const sortObjectKeys = (value: unknown): unknown => Array.isArray(value)
  ? value.map(sortObjectKeys)
  : value !== null && typeof value === 'object'
    ? Object.fromEntries(Object.entries(value)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, nested]) => [key, sortObjectKeys(nested)]))
    : value;

const listTools = async (options: Parameters<typeof registerAllTools>[2]) => {
  const fetch = jest.fn();
  const server = new McpServer({ name: 'improvement-catalog', version: '0.0.0' });
  registerAllTools(server, { fetch } as unknown as VapiClient, options);
  const client = new Client({ name: 'improvement-catalog-client', version: '0.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    return { tools: (await client.listTools()).tools, fetch };
  } finally {
    await client.close();
    await server.close();
  }
};

const ID = '00000000-0000-4000-8000-000000000001';
const ID_2 = '00000000-0000-4000-8000-000000000002';

// One call each tool must accept, read against the API's own body schemas.
const validArguments: Record<string, object> = {
  request_call_health_improvement: { assistantId: ID, issueIds: [ID], requestText: 'Keep the greeting.' },
  list_call_health_improvements: { assistantId: ID },
  get_call_health_improvement: { id: ID, version: 'v2' },
  request_call_health_improvement_version: { id: ID, changeRequestReason: 'smaller_change', parentVersion: 'v1', issueIds: [ID, ID_2] },
  report_call_health_improvement_steps: { id: ID, version: 'v1', steps: [{ id: ID_2, appliedAssistantVersionId: ID }] },
  get_call_health_improvement_limits: {},
  create_call_health_configuration_lock: { lockedLever: 'model', lockOperator: 'one_of', lockValue: ['gpt-4o', 'gpt-4.1'] },
  list_call_health_configuration_locks: {},
  get_call_health_configuration_lock: { id: ID },
  delete_call_health_configuration_lock: { id: ID },
  create_call_health_writing_advice: { adviceText: 'Never promise a callback time.' },
  list_call_health_writing_advice: {},
  get_call_health_writing_advice: { id: ID },
  delete_call_health_writing_advice: { id: ID },
  attach_call_health_constraint: { assistantId: ID, writingAdviceId: ID_2 },
  list_call_health_constraint_attachments: { assistantId: ID },
  get_call_health_constraint_attachment: { id: ID },
  detach_call_health_constraint: { id: ID },
};

const creates = ['request_call_health_improvement', 'request_call_health_improvement_version',
  'create_call_health_configuration_lock', 'create_call_health_writing_advice', 'attach_call_health_constraint'];
const destructive = ['report_call_health_improvement_steps', 'detach_call_health_constraint',
  'delete_call_health_configuration_lock', 'delete_call_health_writing_advice'];

// Listed for the whole Call Health cohort: the API's own 403 gates organizations
// without improvements (see the access test in mcp-call-health-improvement-tools.test.ts).
describe('call health improvement tools/list', () => {
  test('lists none of them without callHealth', async () => {
    const { tools } = await listTools({});
    expect(tools.map(tool => tool.name).sort()).toEqual(defaultCatalog.map(tool => tool.name).sort());
  });

  test('adds 18 tools with callHealth, without calling Vapi', async () => {
    const { tools, fetch } = await listTools({ callHealth: true });
    expect(tools).toHaveLength(defaultCatalog.length + callHealthCatalog.length + 18);
    const earlier = new Set([...defaultCatalog, ...callHealthCatalog].map(tool => tool.name));
    const added = tools.filter(tool => !earlier.has(tool.name));
    expect(added.map(tool => tool.name).sort()).toEqual(Object.keys(validArguments).sort());
    expect(added.map(({ name, description, inputSchema }) => ({ name, description, inputSchema: sortObjectKeys(inputSchema) }))
      .sort((left, right) => (left.name < right.name ? -1 : 1))).toEqual(improvementCatalog);

    for (const { name, annotations } of added) {
      const readOnlyHint = !creates.includes(name) && !destructive.includes(name);
      expect({ name, annotations }).toEqual({ name, annotations: expect.objectContaining({
        title: expect.any(String), readOnlyHint, destructiveHint: destructive.includes(name), openWorldHint: false,
      }) });
    }
    // Each ask starts a paid drafting run that counts against the organization's limits.
    expect(added.filter(tool => tool._meta?.['anthropic/requiresUserInteraction'] === true).map(tool => tool.name).sort())
      .toEqual(['request_call_health_improvement', 'request_call_health_improvement_version']);

    const ajv = new Ajv({ strict: false });
    addFormats.default(ajv);
    for (const tool of added) {
      expect({ name: tool.name, valid: ajv.compile(tool.inputSchema)(validArguments[tool.name]) })
        .toEqual({ name: tool.name, valid: true });
    }
    expect(fetch).not.toHaveBeenCalled();
  });
});
