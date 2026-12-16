import { afterAll, beforeAll, expect, jest, test } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { VapiClient } from '@vapi-ai/server-sdk';
import { registerAllTools } from '../tools/index.js';
import { parseToolResponse } from '../utils/response.js';
import { toolOperations, toolExamples, validateToolUpdate } from '../schemas/tool-openapi.js';
import { CreateToolInputSchema } from '../schemas/index.js';
import { Ajv } from 'ajv';
import addFormats from 'ajv-formats';
import { toolCreateInputContract, toolUpdateInputContract } from '../schemas/tool-openapi.js';

const ajv = new Ajv({ strict: false });
addFormats.default(ajv);
const advertisedCreate = ajv.compile(toolCreateInputContract);
const advertisedUpdate = ajv.compile(toolUpdateInputContract);

const id = '00000000-0000-4000-8000-000000000007';
const base: Record<string, Record<string, unknown>> = {
  apiRequest: { method: 'GET', url: 'https://example.test/data' },
  code: { code: 'return { ok: true };' },
  bash: { subType: 'bash_20241022', name: 'bash' },
  computer: { subType: 'computer_20241022', name: 'computer', displayWidthPx: 800, displayHeightPx: 600 },
  textEditor: { subType: 'text_editor_20241022', name: 'str_replace_editor' },
  sipRequest: { verb: 'INFO' },
};
let saved: Record<string, unknown>;
const create = jest.fn(async (body: Record<string, unknown>) => { saved = { ...body, id, createdAt: '', updatedAt: '' }; return saved; });
const update = jest.fn(async ({ body }: { body: Record<string, unknown> }) => { saved = { ...saved, ...body }; return saved; });
const get = jest.fn(async () => saved);
const fetch = jest.fn(async () => { throw new Error('Bundled lookup must not fetch live schema'); });
let server: McpServer;
let client: Client;
beforeAll(async () => {
  server = new McpServer({ name: 'api-tool-variants', version: '0' });
  const methods = { create, update, get, list: jest.fn(async () => []) };
  registerAllTools(server, { tools: methods, assistants: methods, calls: methods, phoneNumbers: methods, fetch } as unknown as VapiClient);
  client = new Client({ name: 'api-tool-variants-client', version: '0' });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await server.connect(st); await client.connect(ct);
});
afterAll(async () => { await client.close(); await server.close(); });

// All branches are taken from the endpoint union, including code (absent from
// its published discriminator mapping) and update-only knowledgeBase.
test.each(Object.keys(toolOperations.create_tool))('registered MCP creates API variant %s', async type => {
  const input = { type, ...base[type] };
  expect(advertisedCreate(input)).toBe(true);
  const response = await client.callTool({ name: 'create_tool', arguments: input });
  expect(response.isError).not.toBe(true);
  expect(parseToolResponse(response).error).toBeUndefined();
  expect(create).toHaveBeenLastCalledWith(input);
});
test.each(Object.keys(toolOperations.update_tool))('registered MCP updates API variant %s', async type => {
  expect(advertisedUpdate({ id, type, messages: [] })).toBe(true);
  saved = { id, type, createdAt: '', updatedAt: '', ...base[type] };
  const response = await client.callTool({ name: 'update_tool', arguments: { id, messages: [] } });
  expect(response.isError).not.toBe(true);
  expect(parseToolResponse(response).error).toBeUndefined();
  expect(update).toHaveBeenLastCalledWith({ id, body: { messages: [] } });
});

test.each([{ toolId: id }, { id, toolId: id }])('update_tool accepts compatible ID arguments %j', async identifiers => {
  const args = { ...identifiers, messages: [] };
  const catalog = await client.listTools();
  const schema = catalog.tools.find(tool => tool.name === 'update_tool')!.inputSchema;
  expect(ajv.validate(schema, args)).toBe(true);

  saved = { id, type: 'endCall' };
  const response = await client.callTool({ name: 'update_tool', arguments: args });
  expect(response.isError).not.toBe(true);
  expect(get).toHaveBeenLastCalledWith({ id });
  expect(update).toHaveBeenLastCalledWith({ id, body: { messages: [] } });
});

test.each([
  [{}, 'id', 'Provide id or toolId.'],
  [{ id, toolId: '00000000-0000-4000-8000-000000000008' }, 'toolId', 'toolId must match id when both are supplied.'],
])('update_tool rejects missing or conflicting identifiers %j before calling Vapi', async (identifiers, path, message) => {
  const reads = get.mock.calls.length;
  const writes = update.mock.calls.length;
  const response = await client.callTool({ name: 'update_tool', arguments: identifiers });
  expect(response.isError).toBe(true);
  expect(response.structuredContent).toMatchObject({ validationError: { issues: [{ path, message }] } });
  expect(get).toHaveBeenCalledTimes(reads);
  expect(update).toHaveBeenCalledTimes(writes);
});

const legacyToolCases = [
  {
    type: 'apiRequest',
    input: { apiRequest: { url: 'https://example.com/orders', method: 'GET' }, additionalFields: { name: 'lookup_order' } },
    fields: { url: 'https://example.com/orders', method: 'GET', timeoutSeconds: 20, name: 'lookup_order' },
  },
  {
    type: 'transferCall',
    input: { transferCall: { destinations: [{ type: 'number', number: '+15555550100' }] } },
    fields: { destinations: [{ type: 'number', number: '+15555550100' }] },
  },
  {
    type: 'sms',
    input: { sms: { metadata: { from: '+15555550100' } } },
    fields: { metadata: { from: '+15555550100' } },
  },
  {
    type: 'function',
    input: { name: 'lookup_order', function: {
      parameters: { type: 'object', properties: {} },
      server: { url: 'https://example.test/orders' },
    } },
    fields: {
      function: { name: 'lookup_order', parameters: { type: 'object', properties: {} } },
      server: { url: 'https://example.test/orders' },
    },
  },
];

const lastText = (result: Awaited<ReturnType<Client['callTool']>>) =>
  (result.content as { type: string; text?: string }[]).at(-1)?.text;

// The 0.4.0 shape is no longer advertised but is still accepted, with a notice.
test.each(legacyToolCases)('translates the deprecated $type create and update payloads', async ({ type, input, fields }) => {
  const legacyCreate = { type, ...input };
  const created = await client.callTool({ name: 'create_tool', arguments: legacyCreate });
  expect(created.isError).not.toBe(true);
  expect(create).toHaveBeenLastCalledWith({ type, ...fields });
  expect(lastText(created)).toMatch(/^DEPRECATED: this create_tool call used the 0\.4\.0 payload shape\./);

  const legacyUpdate = { toolId: id, ...input };
  saved = { id, type };
  const updated = await client.callTool({ name: 'update_tool', arguments: legacyUpdate });
  expect(updated.isError).not.toBe(true);
  expect(update).toHaveBeenLastCalledWith({ id, body: fields });
  expect(lastText(updated)).toMatch(/^DEPRECATED: this update_tool call used the 0\.4\.0 payload shape\./);
});

test('current-shape writes carry no deprecation notice', async () => {
  const created = await client.callTool({ name: 'create_tool', arguments: { type: 'endCall' } });
  expect(created.isError).not.toBe(true);
  expect(JSON.stringify(created.content)).not.toContain('DEPRECATED');
});

test('maps name-only legacy function updates using the saved tool type', async () => {
  saved = { id, type: 'function', function: { name: 'before', description: 'keep me' } };
  const result = await client.callTool({ name: 'update_tool', arguments: { toolId: id, name: 'after' } });
  expect(result.isError).not.toBe(true);
  expect(update).toHaveBeenLastCalledWith({ id, body: { function: { name: 'after', description: 'keep me' } } });
});

test('legacy additionalFields can explicitly replace a function definition', async () => {
  saved = { id, type: 'function', function: { name: 'before', description: 'replace me' } };
  const definition = { name: 'after' };
  const result = await client.callTool({
    name: 'update_tool',
    arguments: { toolId: id, additionalFields: { function: definition } },
  });
  expect(result.isError).not.toBe(true);
  expect(update).toHaveBeenLastCalledWith({ id, body: { function: definition } });
});

test('rejects mixed write shapes before calling Vapi', async () => {
  const args = { id, url: 'https://example.test/modern', apiRequest: { url: 'https://example.test/legacy' } };
  const reads = get.mock.calls.length;
  const writes = update.mock.calls.length;
  const result = await client.callTool({ name: 'update_tool', arguments: args });
  expect(result.isError).toBe(true);
  expect(get).toHaveBeenCalledTimes(reads);
  expect(update).toHaveBeenCalledTimes(writes);
});

test('advertises only the current write shape and keeps the deprecated toolId alias', () => {
  for (const contract of [toolCreateInputContract, toolUpdateInputContract]) {
    for (const wrapper of ['apiRequest', 'additionalFields', 'sms', 'transferCall']) expect(contract.properties).not.toHaveProperty(wrapper);
    expect(JSON.stringify(contract)).not.toContain('use direct API fields');
  }
  expect(toolUpdateInputContract.properties).toMatchObject({ toolId: { deprecated: true } });
});

test.each([
  {}, { type: 'unknown' }, { type: 'apiRequest', url: 'https://example.test' },
  { type: 'apiRequest', method: 'GET', url: 'https://example.test', timeoutSeconds: 301 },
  { type: 'function', function: { name: 'invalid name' } },
  { type: 'dtmf', sipInfoDtmfEnabled: 'yes' },
  { type: 'endCall', messages: [{ type: 'request-start', content: 'x'.repeat(1001) }] },
  { type: 'computer', subType: 'computer_20241022', name: 'computer' },
  { type: 'sipRequest', verb: 'GET' },
])('full create validation rejects invalid payload: %j', input => {
  expect(CreateToolInputSchema.safeParse(input).success).toBe(false);
});

test.each([{ id: 'invalid', type: 'dtmf' }, { toolId: 'invalid' }, { type: 'dtmf' }, { id, type: 'unknown' }])(
  'advertised update schema rejects an invalid id or type: %j', input => {
    expect(advertisedUpdate(input)).toBe(false);
  }
);

test.each(['create_tool', 'update_tool'] as const)('%s handoff advertises a working inline assistant lookup', async operation => {
  const catalog = await client.listTools();
  const schema = catalog.tools.find(tool => tool.name === operation)!.inputSchema;
  const branches = (schema.oneOf ?? schema.anyOf) as Array<{
    title: string;
    properties: { destinations?: { description: string } };
  }>;
  const handoff = branches.find(branch => branch.title === toolOperations[operation].handoff)!;
  const hint = handoff.properties.destinations!.description;
  expect(hint).toContain('assistantId');
  const args = JSON.parse(hint.match(/read_vapi\((\{[^}]+\})\)/)![1]);
  expect(args).toMatchObject({ mode: 'get_api_schema', tool: operation });
  const result = parseToolResponse(await client.callTool({ name: 'read_vapi', arguments: args }));
  expect(result.schema.properties).toHaveProperty('model');
  expect(result.schema.properties).toHaveProperty('voice');
  expect(result.schema.properties.credentials.items.discriminator.mapping['google.calendar.oauth2-authorization'])
    .toBe('#/components/schemas/CreateGoogleCalendarOAuth2AuthorizationCredentialDTO');
  expect(result.referencedSchemas).toContain('CreateGoogleCalendarOAuth2AuthorizationCredentialDTO');
  expect(fetch).not.toHaveBeenCalled();

  saved = { id, type: 'handoff' };
  const payload = {
    type: 'handoff',
    destinations: [
      { type: 'assistant', assistantId: id },
      { type: 'assistant', assistant: { name: 'Front desk' } },
    ],
  };
  const argsForWrite = operation === 'create_tool' ? payload : { id, ...payload };
  const write = await client.callTool({ name: operation, arguments: argsForWrite });
  expect(write.isError).not.toBe(true);
  expect(saved.destinations).toEqual(payload.destinations);
});

test('discovery permits a nested value that full validation rejects before either write', async () => {
  const input = { type: 'endCall', messages: [{ type: 'request-start', content: 42 }] };
  saved = { id, type: 'endCall' };
  for (const [operation, args, advertised, write] of [
    ['create_tool', input, advertisedCreate, create],
    ['update_tool', { id, ...input }, advertisedUpdate, update],
  ] as const) {
    expect(advertised(args)).toBe(true);
    const callsBefore = write.mock.calls.length;
    const result = await client.callTool({ name: operation, arguments: args });
    expect(result.isError).toBe(true);
    expect(write).toHaveBeenCalledTimes(callsBefore);
  }
});
test('discovery lists bundled types and resolves their exact DTO and referenced examples without network', async () => {
  const catalog = parseToolResponse(await client.callTool({ name: 'get_api_schema', arguments: { tool: 'create_tool' } }));
  expect(catalog.types).toContainEqual({ type: 'google.sheets.row.append', schema: 'CreateGoogleSheetsRowAppendToolDTO' });
  expect(catalog.types).toHaveLength(Object.keys(toolOperations.create_tool).length);
  const current = await client.callTool({ name: 'read_vapi', arguments: { mode: 'search_api_schema', tool: 'create_tool' } });
  expect(current.structuredContent).toMatchObject({ status: 'found', types: catalog.types });
  const details = parseToolResponse(await client.callTool({ name: 'get_api_schema', arguments: { tool: 'create_tool', name: 'CreateFunctionToolDTO' } }));
  expect(details.schema.properties.function).toBeDefined();
  expect(details.referencedSchemas).toContain('OpenAIFunction');
  expect(details.examples).toEqual(toolExamples.CreateFunctionToolDTO);
  const nested = parseToolResponse(await client.callTool({ name: 'get_api_schema', arguments: { tool: 'create_tool', name: 'ToolRejectionPlan' } }));
  expect(nested.schema.properties.conditions.examples.length).toBeGreaterThan(0);
  expect(fetch).not.toHaveBeenCalled();
});
test('bundled discovery masks credential example values and retains their schema', async () => {
  const result = parseToolResponse(await client.callTool({
    name: 'get_api_schema',
    arguments: { tool: 'create_tool', name: 'CreateInworldCredentialDTO' },
  }));
  expect(result.schema.properties.apiKey).toMatchObject({ type: 'string', example: '[REDACTED]' });
});
test('every progressively disclosed worked request validates against the bundled API', () => {
  for (const examples of Object.values(toolExamples)) for (const example of examples) {
    expect(CreateToolInputSchema.parse(example)).toEqual(example);
  }
});
test('sparse function/server updates preserve configuration while allowing explicit replacements', async () => {
  saved = { id, type: 'function', createdAt: '', updatedAt: '', function: { name: 'lookup', description: 'Old', parameters: { type: 'object', properties: {} } }, server: { url: 'https://example.test', headers: { Authorization: 'fake' }, timeoutSeconds: 12 } };
  const input = { id, type: 'function', function: { description: 'New' }, server: { timeoutSeconds: 25 } };
  expect(advertisedUpdate(input)).toBe(true);
  await client.callTool({ name: 'update_tool', arguments: input });
  expect(saved.function).toMatchObject({ name: 'lookup', description: 'New', parameters: { type: 'object', properties: {} } });
  expect(saved.server).toEqual({ url: 'https://example.test', headers: { Authorization: 'fake' }, timeoutSeconds: 25 });
});
test('unknown extension fields are preserved according to the published open object contract', () => {
  const input = { type: 'dtmf', extensionField: { nested: 'value' } };
  expect(CreateToolInputSchema.parse(input)).toEqual(input);
});
test('request type changes and invalid nested updates are rejected', () => {
  expect(() => validateToolUpdate('dtmf', { type: 'endCall' })).toThrow();
  expect(() => validateToolUpdate('endCall', { messages: [{ type: 'request-start', content: 42 }] })).toThrow();
});
test('snapshot catalog exactly covers the saved endpoint unions', () => {
  const snapshot = JSON.parse(readFileSync(new URL('../schemas/tool-openapi.json', import.meta.url), 'utf8'));
  for (const operation of ['create_tool', 'update_tool'] as const) {
    for (const [type, dto] of Object.entries(toolOperations[operation])) expect(snapshot.definitions[dto].properties.type.enum).toEqual([type]);
  }
});

test('real SDK preserves API tool payloads over a mocked HTTP transport', async () => {
  const { VapiClient } = await import('@vapi-ai/server-sdk');
  const { registerToolTools } = await import('../tools/tool.js');
  const requests: { url: string; method: string; body: unknown }[] = [];
  let state: Record<string, unknown> = {};
  const sdk = new VapiClient({ token: 'fake-token', fetch: async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    requests.push({ url, method, body });
    if (method === 'POST') state = { ...body, id, createdAt: '', updatedAt: '' };
    if (method === 'PATCH') state = { ...state, ...body };
    return new Response(JSON.stringify(state), { status: 200, headers: { 'Content-Type': 'application/json' } });
  } });
  const sdkServer = new McpServer({ name: 'sdk-wire', version: '0' });
  registerToolTools(sdkServer, sdk);
  const sdkClient = new Client({ name: 'sdk-wire-client', version: '0' });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await sdkServer.connect(st); await sdkClient.connect(ct);
  try {
    const payload = { type: 'code', code: 'return { ok: true };', messages: [{ type: 'request-start', content: 'Processing.' }] };
    const created = parseToolResponse(await sdkClient.callTool({ name: 'create_tool', arguments: payload }));
    expect(created.error).toBeUndefined();
    const updated = parseToolResponse(await sdkClient.callTool({ name: 'update_tool', arguments: { id, code: 'return { ok: false };' } }));
    expect(updated.error).toBeUndefined();
    expect(requests.map(r => [new URL(r.url).pathname, r.method, r.body])).toEqual([
      ['/tool', 'POST', payload],
      [`/tool/${id}`, 'GET', undefined],
      [`/tool/${id}`, 'PATCH', { code: 'return { ok: false };' }],
    ]);
    expect(state.messages).toEqual(payload.messages);

    for (const { type, input, fields } of legacyToolCases) {
      state = { id, type };
      const result = await sdkClient.callTool({ name: 'update_tool', arguments: { toolId: id, ...input } });
      expect(result.isError).not.toBe(true);
      expect(requests.at(-1)).toEqual({ url: expect.any(String), method: 'PATCH', body: fields });
    }
  } finally { await sdkClient.close(); await sdkServer.close(); }
});

// Clients that ignore oneOf/anyOf branches send undeclared fields as JSON text,
// so every variant field must also be declared, with its types, at the top level.
type Schema = { type?: string | string[]; description?: string; items?: Schema; properties?: Record<string, Schema>; oneOf?: Schema[]; anyOf?: Schema[] };
const typesOf = (schema: Schema | undefined): string[] => schema?.type
  ? [schema.type].flat()
  : (schema?.anyOf ?? schema?.oneOf ?? []).flatMap(typesOf);
test.each<[string, unknown]>([
  ['create_tool', toolCreateInputContract],
  ['update_tool', toolUpdateInputContract],
])('%s declares every variant field at the top level', (_, contract) => {
  const { properties: top = {}, oneOf, anyOf } = contract as Schema;
  const branches = oneOf ?? anyOf ?? [];
  for (const branch of branches) {
    for (const [name, field] of Object.entries(branch.properties ?? {})) {
      expect({ name, declared: Object.hasOwn(top, name) }).toEqual({ name, declared: true });
      // Each branch keeps its own types for clients that read variants.
      if (name !== 'type') expect({ name, branchTyped: typesOf(field).length > 0 }).toEqual({ name, branchTyped: true });
      for (const type of typesOf(field)) expect({ name, types: typesOf(top[name]) }).toEqual({ name, types: expect.arrayContaining([type]) });
    }
  }
  expect(top).toMatchObject({
    messages: { type: 'array', items: { type: 'object' } }, server: { type: 'object' },
    destinations: { type: 'array', items: { type: 'object' } },
    timeoutSeconds: { type: 'number' }, async: { type: 'boolean' }, body: { type: ['object', 'string'] },
  });
  expect(top.name.description).toContain('function.name');
  expect(top.description.description).toContain('function.description');
});

// Codex treats an array without items as an array of strings.
test.each<[string, unknown]>([
  ['create_tool', toolCreateInputContract],
  ['update_tool', toolUpdateInputContract],
])('%s gives every advertised array an item type', (_, contract) => {
  const { properties: top = {}, oneOf, anyOf } = contract as Schema;
  const fields = [
    ...Object.entries(top),
    ...(oneOf ?? anyOf ?? []).flatMap(branch => Object.entries(branch.properties ?? {})),
  ];
  for (const [name, field] of fields) {
    if (typesOf(field).includes('array')) expect({ name, items: typesOf(field.items).length > 0 }).toEqual({ name, items: true });
  }
});

test('advertised schemas accept nonempty object arrays', () => {
  const destinations = [{ type: 'number', number: '+15555550100' }];
  const messages = [{ type: 'request-start', content: 'One moment.' }];
  expect(advertisedCreate({ type: 'transferCall', destinations, messages })).toBe(true);
  expect(advertisedUpdate({ id, type: 'transferCall', destinations, messages })).toBe(true);
});
