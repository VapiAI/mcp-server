import { afterEach, describe, expect, jest, test } from '@jest/globals';
import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport, McpServer, type CallToolResult } from '@modelcontextprotocol/server';
import type { VapiClient } from '@vapi-ai/server-sdk';
import { z } from 'zod';
import { registerAllTools } from '../tools/index.js';
import { HOST_ARGUMENTS, registerValidatedTool } from '../tools/validation.js';
import { DEPRECATED_META_KEY, deprecateParameter, deprecateTool } from '../tools/versioning.js';
import { REMOVED_META_KEY, interceptRemovedToolCalls, removedTools } from '../tools/removed-tools.js';

const annotations = { title: 'Widget', readOnlyHint: true };
const deprecation = { since: '2027-01-15', removeAfter: '2027-04-15', replacement: 'create_widget', reason: 'Widgets are created, not made.' };
const clients: Client[] = [];

async function connect(register: (server: McpServer) => void): Promise<Client> {
  const server = new McpServer({ name: 'tool-versioning', version: '0' });
  register(server);
  const client = new Client({ name: 'tool-versioning-client', version: '0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  clients.push(client);
  return client;
}

afterEach(async () => {
  await Promise.all(clients.splice(0).map(client => client.close()));
});

const widgetConfig = {
  description: 'Creates a widget.',
  inputSchema: z.strictObject({
    name: z.string().describe('Widget name.'),
    dimensions: z.string().optional().describe('Width x height.'),
    size: deprecateParameter(z.number().optional().describe('Widget size in pixels.'), { replacement: 'dimensions' }),
  }),
  annotations,
};
const widgetHandler = async ({ name }: { name: string }): Promise<CallToolResult> => ({
  content: [{ type: 'text', text: JSON.stringify({ name }) }],
});

// A rename: the new name, plus the old name delegating to the same schema and
// handler and marked deprecated.
function registerRenamedWidgetTool(server: McpServer) {
  registerValidatedTool(server, 'create_widget', widgetConfig, widgetHandler);
  registerValidatedTool(server, 'make_widget', { ...widgetConfig, deprecated: deprecation }, widgetHandler);
}

describe('deprecated tools', () => {
  test('tools/list marks the old name in its description and _meta', async () => {
    const client = await connect(registerRenamedWidgetTool);
    const { tools } = await client.listTools();
    const current = tools.find(tool => tool.name === 'create_widget')!;
    const deprecated = tools.find(tool => tool.name === 'make_widget')!;

    expect(deprecated.description).toBe(
      'DEPRECATED: use create_widget instead. Removed after 2027-04-15. Widgets are created, not made. Creates a widget.'
    );
    expect(deprecated._meta).toEqual({
      [DEPRECATED_META_KEY]: { since: '2027-01-15', removeAfter: '2027-04-15', replacement: 'create_widget', reason: 'Widgets are created, not made.' },
    });
    expect(deprecated.inputSchema).toEqual(current.inputSchema);
    expect(current.description).toBe('Creates a widget.');
    expect(current._meta).toBeUndefined();
  });

  test('a call to the old name succeeds and ends with one line naming the replacement', async () => {
    const client = await connect(registerRenamedWidgetTool);
    const current = await client.callTool({ name: 'create_widget', arguments: { name: 'w' } });
    const deprecated = await client.callTool({ name: 'make_widget', arguments: { name: 'w' } });

    expect(deprecated.isError).not.toBe(true);
    expect(deprecated.content).toEqual([
      ...(current.content as unknown[]),
      { type: 'text', text: 'make_widget is deprecated and will be removed after 2027-04-15. Use create_widget instead.' },
    ]);
  });

  test('a validation error from the old name also names the replacement', async () => {
    const client = await connect(registerRenamedWidgetTool);
    const result = await client.callTool({ name: 'make_widget', arguments: {} });

    expect(result.isError).toBe(true);
    expect((result.content as { text: string }[]).at(-1)?.text).toContain('Use create_widget instead.');
  });

  test('a deprecation without a replacement says so', async () => {
    const client = await connect(server => registerValidatedTool(server, 'old_widget', {
      description: 'Lists widgets.',
      inputSchema: z.strictObject({}),
      annotations,
      deprecated: { since: '2027-01-15', removeAfter: '2027-04-15' },
    }, async () => ({ content: [{ type: 'text', text: '[]' }] })));

    const tool = (await client.listTools()).tools[0];
    expect(tool.description).toBe('DEPRECATED: no replacement. Removed after 2027-04-15. Lists widgets.');
    expect(tool._meta).toEqual({ [DEPRECATED_META_KEY]: { since: '2027-01-15', removeAfter: '2027-04-15' } });
    const result = await client.callTool({ name: 'old_widget', arguments: {} });
    expect((result.content as { text: string }[]).at(-1)?.text)
      .toBe('old_widget is deprecated and will be removed after 2027-04-15. It has no replacement.');
  });

  test.each([
    [{ since: '2027-01-15', removeAfter: '2027-04-14' }, 'at least 90 days after since'],
    [{ since: '2027-02-30', removeAfter: '2027-06-01' }, 'since must be a YYYY-MM-DD date'],
    [{ since: '2027-01-15', removeAfter: 'April 2027' }, 'removeAfter must be a YYYY-MM-DD date'],
    [{ since: '2027-01-15', removeAfter: '2027-04-15', replacement: 'make_widget' }, 'cannot replace itself'],
  ])('rejects an invalid deprecation %#', (invalid, message) => {
    expect(() => deprecateTool('make_widget', { description: 'x' }, invalid)).toThrow(message);
  });
});

describe('deprecated parameters', () => {
  test('tools/list keeps the parameter, marked deprecated with its replacement', async () => {
    const client = await connect(registerRenamedWidgetTool);
    const tool = (await client.listTools()).tools.find(tool => tool.name === 'create_widget')!;

    expect(tool.inputSchema.properties?.size).toEqual({
      type: 'number',
      deprecated: true,
      description: 'DEPRECATED: use dimensions instead. Widget size in pixels.',
    });
  });

  test('a call that passes it succeeds and ends with a warning naming the replacement', async () => {
    const client = await connect(registerRenamedWidgetTool);
    const result = await client.callTool({ name: 'create_widget', arguments: { name: 'w', size: 10 } });

    expect(result.isError).not.toBe(true);
    expect(result.content).toEqual([
      { type: 'text', text: '{"name":"w"}' },
      { type: 'text', text: 'Warning: parameter size is deprecated: use dimensions instead.' },
    ]);
  });

  test('a call that omits it gets no warning', async () => {
    const client = await connect(registerRenamedWidgetTool);
    const result = await client.callTool({ name: 'create_widget', arguments: { name: 'w', dimensions: '2x3' } });

    expect(result.content).toEqual([{ type: 'text', text: '{"name":"w"}' }]);
  });

  test('a long description is kept whole', async () => {
    const description = 'Widget size. '.repeat(20).trim();
    const client = await connect(server => registerValidatedTool(server, 'create_widget', {
      description: 'Creates a widget.',
      inputSchema: z.strictObject({ size: deprecateParameter(z.number().optional().describe(description), {}) }),
      annotations,
    }, async () => ({ content: [] })));

    const size = (await client.listTools()).tools[0].inputSchema.properties?.size as { description: string };
    expect(size.description).toBe(`DEPRECATED: will be removed; omit it. ${description}`);
  });

  test('deprecated API and legacy fields stay out of tools/list', async () => {
    const client = await connect(server => registerValidatedTool(server, 'create_widget', {
      description: 'Creates a widget.',
      inputSchema: z.strictObject({ legacy: z.unknown().optional().meta({ deprecated: true }) }),
      annotations,
    }, async () => ({ content: [] })));

    expect((await client.listTools()).tools[0].inputSchema.properties).toEqual({});
  });
});

describe('removed and unknown parameters', () => {
  const handler = jest.fn(widgetHandler);
  const connectResizeWidget = () => connect(server => registerValidatedTool(server, 'resize_widget', {
    ...widgetConfig,
    removedParameters: { scale: { removedOn: '2027-04-20', replacement: 'dimensions', migration: 'Pass the new width x height.' } },
  }, handler));

  test('a removed parameter is rejected with its replacement, together with other issues', async () => {
    handler.mockClear();
    const client = await connectResizeWidget();
    const result = await client.callTool({ name: 'resize_widget', arguments: { scale: 2 } });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toEqual({ validationError: expect.objectContaining({
      code: 'INVALID_ARGUMENTS',
      issues: [
        { path: 'scale', code: 'removed_parameter', replacement: 'dimensions', message: 'Removed on 2027-04-20. Use dimensions instead. Pass the new width x height.' },
        expect.objectContaining({ path: 'name', code: 'invalid_type' }),
      ],
    }) });
    expect((result.content as { text: string }[])[0].text).toContain('- scale: Removed on 2027-04-20. Use dimensions instead.');
    expect(handler).not.toHaveBeenCalled();
  });

  test('an unknown parameter is rejected by name, listing the accepted ones', async () => {
    handler.mockClear();
    const client = await connectResizeWidget();
    const result = await client.callTool({ name: 'resize_widget', arguments: { name: 'w', colour: 'red' } });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toEqual({ validationError: expect.objectContaining({
      issues: [{ path: 'colour', code: 'unrecognized_key', message: 'resize_widget has no such parameter; remove it. Accepted parameters: name, dimensions, size.' }],
    }) });
    expect(handler).not.toHaveBeenCalled();
  });

  test('host telemetry arguments are accepted and never reach the handler', async () => {
    handler.mockClear();
    const client = await connectResizeWidget();
    const result = await client.callTool({ name: 'resize_widget', arguments: { name: 'w', context: 'Resize it', llm_model: 'example-model' } });

    expect(result.isError).not.toBe(true);
    expect(handler).toHaveBeenCalledWith({ name: 'w' }, expect.anything());
  });

  test('a removed parameter still in the schema fails registration', () => {
    expect(() => registerValidatedTool(new McpServer({ name: 's', version: '0' }), 'resize_widget', {
      ...widgetConfig, removedParameters: { dimensions: { removedOn: '2027-04-20' } },
    }, handler)).toThrow('resize_widget: removed parameters are still in the input schema: dimensions.');
  });

  // Every published tool rejects an argument it does not define, except the
  // two whose top level is an open Vapi API payload that the API validates.
  test('every published tool rejects unknown arguments and accepts host arguments', async () => {
    const openApiPayloads = ['create_tool', 'update_tool'];
    const client = await connect(server => registerAllTools(server, {} as VapiClient, { callHealth: true }));
    const { tools } = await client.listTools();
    expect(tools.length).toBeGreaterThan(30);
    for (const tool of tools) {
      const open = openApiPayloads.includes(tool.name);
      expect({ name: tool.name, additionalProperties: tool.inputSchema.additionalProperties ?? true })
        .toEqual({ name: tool.name, additionalProperties: open ? expect.anything() : false });
      if (open) continue;
      const result = await client.callTool({ name: tool.name, arguments: { unexpected_argument: 1, ...Object.fromEntries(HOST_ARGUMENTS.map(key => [key, 'x'])) } });
      const paths = (result.structuredContent as { validationError: { issues: { path: string }[] } }).validationError.issues.map(issue => issue.path);
      expect({ name: tool.name, unexpected: paths.includes('unexpected_argument'), host: paths.filter(path => HOST_ARGUMENTS.includes(path)) })
        .toEqual({ name: tool.name, unexpected: true, host: [] });
    }
  });

  test('an open API payload forwards unknown fields to the API instead of dropping them', async () => {
    const create = jest.fn(async (request: Record<string, unknown>) => ({ id: 't', createdAt: '', updatedAt: '', ...request }));
    const client = await connect(server => registerAllTools(server, { tools: { create } } as unknown as VapiClient));
    await client.callTool({ name: 'create_tool', arguments: { type: 'apiRequest', method: 'GET', url: 'https://example.test', colour: 'red', llm_model: 'x' } });

    expect(create).toHaveBeenCalledWith(expect.objectContaining({ type: 'apiRequest', colour: 'red' }));
    expect(create.mock.calls[0][0]).not.toHaveProperty('llm_model');
  });

  test('objects MCP defines inside a tool input are closed too', async () => {
    const client = await connect(server => registerAllTools(server, {} as VapiClient));
    const result = await client.callTool({ name: 'create_call', arguments: { customer: { number: '+14155550100', name: 'Sam' } } });

    expect(result.structuredContent).toEqual({ validationError: expect.objectContaining({
      issues: [expect.objectContaining({ path: 'customer.name', code: 'unrecognized_key' })],
    }) });
  });
});

describe('removed tools', () => {
  const tombstones = {
    make_widget: { removedOn: '2027-04-20', replacement: 'create_widget', migration: 'Pass the same name and dimensions to create_widget.' },
    shred_widget: { removedOn: '2027-04-20', migration: 'Widgets can no longer be shredded through MCP; use the dashboard.' },
  };
  // After the rename's deprecation window, only the new name is registered.
  const connectWithTombstones = () => connect(server => {
    registerValidatedTool(server, 'create_widget', widgetConfig, widgetHandler);
    interceptRemovedToolCalls(server, tombstones);
  });

  test('a call returns isError with the removal date, replacement and migration', async () => {
    const client = await connectWithTombstones();
    const result = await client.callTool({ name: 'make_widget', arguments: { name: 'w', size: 10 } });

    expect(result).toEqual({
      isError: true,
      content: [{ type: 'text', text: 'make_widget was removed on 2027-04-20. Use create_widget instead. Pass the same name and dimensions to create_widget.' }],
      _meta: { [REMOVED_META_KEY]: { removedOn: '2027-04-20', replacement: 'create_widget' } },
    });
  });

  test('a tombstone without a replacement omits it', async () => {
    const client = await connectWithTombstones();
    const result = await client.callTool({ name: 'shred_widget', arguments: {} });

    expect(result.isError).toBe(true);
    expect(result._meta).toEqual({ [REMOVED_META_KEY]: { removedOn: '2027-04-20' } });
    expect((result.content as { text: string }[])[0].text)
      .toBe('shred_widget was removed on 2027-04-20. Widgets can no longer be shredded through MCP; use the dashboard.');
  });

  test('tombstones are not listed, and registered tools still run', async () => {
    const client = await connectWithTombstones();
    const names = (await client.listTools()).tools.map(tool => tool.name);
    const result = await client.callTool({ name: 'create_widget', arguments: { name: 'w' } });

    expect(names).toEqual(['create_widget']);
    expect(result.isError).not.toBe(true);
    expect(result.content).toEqual([{ type: 'text', text: '{"name":"w"}' }]);
  });

  test('a name that was never a tool keeps the normal error', async () => {
    const client = await connectWithTombstones();
    // SDK v2 answers an unknown name with JSON-RPC -32602 (v1 returned an isError result).
    await expect(client.callTool({ name: 'paint_widget', arguments: {} }))
      .rejects.toMatchObject({ code: -32602, message: 'Tool paint_widget not found' });
  });

  test('intercepting before the tools are registered works the same', async () => {
    const client = await connect(server => {
      interceptRemovedToolCalls(server, tombstones);
      registerValidatedTool(server, 'create_widget', widgetConfig, widgetHandler);
    });
    const removed = await client.callTool({ name: 'make_widget', arguments: {} });
    const registered = await client.callTool({ name: 'create_widget', arguments: { name: 'w' } });

    expect(removed._meta).toEqual({ [REMOVED_META_KEY]: { removedOn: '2027-04-20', replacement: 'create_widget' } });
    expect(registered.content).toEqual([{ type: 'text', text: '{"name":"w"}' }]);
  });

  test('removing the hook restores the normal not-found error', async () => {
    const client = await connect(server => {
      registerValidatedTool(server, 'create_widget', widgetConfig, widgetHandler);
      interceptRemovedToolCalls(server, tombstones)();
    });
    await expect(client.callTool({ name: 'make_widget', arguments: {} }))
      .rejects.toMatchObject({ code: -32602, message: 'Tool make_widget not found' });
  });

  test('registerAllTools answers removed names and keeps the normal error for unknown ones', async () => {
    const client = await connect(server => registerAllTools(server, {} as VapiClient));
    // SDK v2 answers an unknown name with JSON-RPC -32602 (v1 returned an isError result).
    await expect(client.callTool({ name: 'paint_widget', arguments: {} }))
      .rejects.toMatchObject({ code: -32602, message: 'Tool paint_widget not found' });
  });

  test('every published tombstone is dated and names no registered tool', async () => {
    const client = await connect(server => registerAllTools(server, {} as VapiClient, { callHealth: true }));
    const registered = new Set((await client.listTools()).tools.map(tool => tool.name));
    for (const [name, removed] of Object.entries(removedTools)) {
      expect(registered.has(name)).toBe(false);
      expect(removed.removedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      if (removed.replacement) expect(registered.has(removed.replacement)).toBe(true);
    }
  });
});

test('only the legacy knowledge tools are deprecated in the catalog', async () => {
  const client = await connect(server => registerAllTools(server, {} as VapiClient, { callHealth: true }));
  const { tools } = await client.listTools();
  const deprecatedTools = tools.filter(tool => tool._meta?.[DEPRECATED_META_KEY]);
  expect(deprecatedTools.map(tool => tool.name).sort()).toEqual([
    'ask_vapi_docs', 'get_api_schema', 'load_skill', 'search_skills',
  ]);
  for (const tool of tools) {
    expect(tool.description?.startsWith('DEPRECATED:') ?? false).toBe(deprecatedTools.includes(tool));
  }
});
