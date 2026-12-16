import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ToolListChangedNotificationSchema, type CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { VapiClient } from '@vapi-ai/server-sdk';
import { DOCS_MCP_URL } from '../tools/read-vapi/modes/docs.js';
import { registerAllTools } from '../tools/index.js';

const page = 'https://docs.vapi.ai/calls/assistant-based-warm-transfer';
const revision = 'a'.repeat(40);
const skillContent = '---\nname: simulations\ndescription: Test a voice agent.\n---\n# Simulations\n';
const skillApi = 'https://api.github.com/repos/VapiAI/skills';
const schema = { type: 'object', properties: { target: { $ref: '#/components/schemas/Target' } } };

let client: Client;
let server: McpServer;
let registration: ReturnType<typeof registerAllTools>;
let calls: Array<{ name: string; arguments: Record<string, unknown> }>;
let docsResponse: CallToolResult | Error;
let vapiFetch: ReturnType<typeof jest.fn<typeof fetch>>;

beforeEach(async () => {
  calls = [];
  docsResponse = { content: [{ type: 'text', text: 'No results found.' }] };
  vapiFetch = jest.fn<typeof fetch>(async () => Response.json({ components: { schemas: { TransferPlan: schema } } }));
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    if (url === `${skillApi}/commits/main`) return Response.json({ sha: revision });
    if (url === `${skillApi}/git/trees/${revision}?recursive=1`) {
      return Response.json({ truncated: false, tree: [{ type: 'blob', mode: '100644', path: 'simulations/SKILL.md' }] });
    }
    if (url === `https://raw.githubusercontent.com/VapiAI/skills/${revision}/simulations/SKILL.md`) return new Response(skillContent);

    expect(url).toBe(DOCS_MCP_URL);
    expect(new Headers(init?.headers).get('Authorization')).toBeNull();
    const message = JSON.parse(String(init?.body));
    if (message.method === 'notifications/initialized') return new Response(null, { status: 202 });
    if (message.method === 'initialize') {
      return Response.json({ jsonrpc: '2.0', id: message.id, result: {
        protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'fern', version: '1' },
      } });
    }
    expect(message.method).toBe('tools/call');
    calls.push(message.params);
    if (docsResponse instanceof Error) throw docsResponse;
    return Response.json({ jsonrpc: '2.0', id: message.id, result: docsResponse });
  });
  server = new McpServer({ name: 'knowledge-test', version: '0' }, {
    debouncedNotificationMethods: ['notifications/tools/list_changed'],
  });
  registration = registerAllTools(server, { fetch: vapiFetch } as unknown as VapiClient);
  client = new Client({ name: 'knowledge-test-client', version: '0' });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await server.connect(st);
  await client.connect(ct);
});

afterEach(async () => {
  await client?.close();
  await server?.close();
  jest.restoreAllMocks();
});

async function knowledge(args: Record<string, unknown>) {
  return client.callTool({ name: 'read_vapi', arguments: args }) as Promise<CallToolResult>;
}

test('routes both docs searches to Fern and keeps sources and excerpts for later fetches', async () => {
  const hit = { url: `${page}#settings`, title: 'Transfers', excerpt: 'Set up the destination.' };
  docsResponse = { content: [], structuredContent: { results: [hit] } };
  const topic = await knowledge({ mode: 'search_docs', query: 'How do warm transfers work?' });
  const exact = await knowledge({
    mode: 'keyword_search', query: 'transferPlan', additionalQueries: ['warm transfer'], includeExcerpts: true, topK: 1,
  });
  expect(calls).toEqual([
    { name: 'searchDocs', arguments: { query: 'How do warm transfers work?', topK: 8 } },
    { name: 'keywordSearch', arguments: { query: 'transferPlan', additionalQueries: ['warm transfer'], includeExcerpts: true, topK: 1 } },
  ]);
  expect(topic.structuredContent).toEqual({ mode: 'search_docs', status: 'found', results: [hit] });
  expect(exact.structuredContent).toEqual({ mode: 'keyword_search', status: 'found', results: [hit] });
});

test('fetches the exact docs result URL and preserves Markdown and the canonical source', async () => {
  const markdown = '# Transfers\n\nUse the **destination** field.';
  docsResponse = { content: [{ type: 'text', text: markdown }], structuredContent: { url: page } };
  const fetched = await knowledge({ mode: 'fetch_page', url: `${page}#settings` });
  expect(calls).toEqual([{ name: 'fetchPage', arguments: { path: `${page}#settings` } }]);
  expect(fetched.structuredContent).toEqual({ mode: 'fetch_page', status: 'found', sourceUrl: page, offset: 0, markdown });
  expect(fetched.content).toEqual([{ type: 'text', text: JSON.stringify(fetched.structuredContent) }]);
});

test('reads a long page in bounded chunks without dropping or breaking characters', async () => {
  const markdown = `${'a'.repeat(7_999)}📞\n${'b'.repeat(3_000)}`;
  docsResponse = { content: [{ type: 'text', text: markdown }], structuredContent: { url: page } };
  const first = await knowledge({ mode: 'fetch_page', url: page });
  expect(first.structuredContent).toMatchObject({ offset: 0, nextOffset: 7_999 });
  const second = await knowledge({ mode: 'fetch_page', url: page, offset: first.structuredContent?.nextOffset });
  expect(second.structuredContent).not.toHaveProperty('nextOffset');
  expect([first.structuredContent?.markdown, second.structuredContent?.markdown].join('')).toBe(markdown);
  expect(calls.every(call => !Object.hasOwn(call.arguments, 'offset'))).toBe(true);
});

test('uses synthesis only when requested and distinguishes source-backed answers from no evidence', async () => {
  docsResponse = { content: [{ type: 'text', text: 'This answer lacks sources.' }] };
  const absent = await knowledge({ mode: 'ask_docs', query: 'How do I configure an endCall tool?' });
  expect(absent.isError).not.toBe(true);
  expect(absent.structuredContent).toMatchObject({ status: 'no_evidence', recovery: expect.stringContaining('search_docs') });
  const answer = `Transfer the caller to the destination. [Docs](${page})`;
  docsResponse = { content: [{ type: 'text', text: answer }] };
  const sourced = await knowledge({ mode: 'ask_docs', query: 'Describe transfers' });
  expect(calls.map(call => call.name)).toEqual(['askDocs', 'askDocs']);
  expect(sourced.structuredContent).toEqual({ mode: 'ask_docs', status: 'found', answer, sourceUrls: [page], truncated: false });
});

test('preserves trailing citation footnotes when a sourced answer exceeds the response limit', async () => {
  const citation = `[^1]: ${page}`;
  const text = `Use the transfer guide.[^1]\n\n${'Evidence. '.repeat(2_000)}\n\n${citation}`;
  docsResponse = { content: [{ type: 'text', text }] };
  const sourced = await knowledge({ mode: 'ask_docs', query: 'Describe transfers' });
  expect(sourced.structuredContent).toMatchObject({ status: 'found', sourceUrls: [page], truncated: true });
  const answer = sourced.structuredContent?.answer as string;
  expect(answer.startsWith('Use the transfer guide.[^1]')).toBe(true);
  expect(answer.endsWith(citation)).toBe(true);
  expect(answer.length).toBeLessThanOrEqual(16_000);
});

test('distinguishes missing sources, an MCP error, and a failed docs request', async () => {
  expect((await knowledge({ mode: 'keyword_search', query: 'unknown' })).structuredContent)
    .toMatchObject({ status: 'no_evidence', results: [], recovery: expect.stringContaining('search_docs') });
  docsResponse = { content: [{ type: 'text', text: `Fetch failed: no page found at ${page}` }] };
  expect((await knowledge({ mode: 'fetch_page', url: page })).structuredContent).toMatchObject({ status: 'no_evidence' });
  docsResponse = { isError: true, content: [{ type: 'text', text: 'Unexpected upstream error' }] };
  const failed = await knowledge({ mode: 'search_docs', query: 'transfers' });
  expect(failed).toMatchObject({ isError: true, structuredContent: { error: { code: 'DOCS_UPSTREAM_ERROR' } } });
  docsResponse = new Error('Do not echo this upstream diagnostic');
  const unavailable = await knowledge({ mode: 'search_docs', query: 'transfers' });
  expect(unavailable).toMatchObject({ isError: true, structuredContent: { error: { code: 'DOCS_REQUEST_FAILED', recovery: expect.stringContaining('keyword_search') } } });
  expect(JSON.stringify(unavailable)).not.toContain('Do not echo');
});

test('reuses public skill snapshots and OpenAPI components across modes', async () => {
  const found = await knowledge({ mode: 'search_skills', query: 'simulations' });
  expect(found.structuredContent).toMatchObject({ status: 'found', revision, skills: [{ name: 'simulations' }] });
  const loaded = await knowledge({ mode: 'load_skill', name: 'simulations' });
  expect(loaded.structuredContent).toMatchObject({ status: 'found', path: 'SKILL.md', content: skillContent });
  expect(globalThis.fetch).toHaveBeenCalledTimes(3);

  const matches = await knowledge({ mode: 'search_api_schema', query: 'transfer' });
  expect(matches.structuredContent).toMatchObject({ status: 'found', matches: ['TransferPlan'] });
  const definition = await knowledge({ mode: 'get_api_schema', name: 'TransferPlan' });
  expect(definition.structuredContent).toMatchObject({ status: 'found', schema, referencedSchemas: ['Target'] });
  expect((await knowledge({ mode: 'get_api_schema', name: 'Transfer' })).structuredContent)
    .toMatchObject({ status: 'no_evidence', similar: ['TransferPlan'] });
  expect(vapiFetch).toHaveBeenCalledTimes(1);
  expect(calls).toEqual([]);
});

test('serves assistant provider schemas from the bundled snapshot the validator uses', async () => {
  const catalog = await knowledge({ mode: 'search_api_schema', tool: 'create_assistant' });
  expect(catalog.structuredContent).toMatchObject({
    status: 'found', tool: 'create_assistant',
    transcriber: expect.arrayContaining([{ provider: 'soniox', schema: 'SonioxTranscriber' }]),
    voice: expect.arrayContaining([{ provider: '11labs', schema: 'ElevenLabsVoice' }]),
    llm: expect.arrayContaining([{ provider: 'anthropic', schema: 'AnthropicModel' }]),
  });
  const soniox = await knowledge({ mode: 'get_api_schema', tool: 'update_assistant', name: 'SonioxTranscriber' });
  expect(soniox.structuredContent).toMatchObject({
    status: 'found', name: 'SonioxTranscriber',
    schema: { properties: { model: { enum: expect.arrayContaining(['stt-rt-v6']) }, language: expect.any(Object) } },
  });
  // The LLM schema omits the fields instructions and toolIds set.
  const openai = await knowledge({ mode: 'get_api_schema', tool: 'create_assistant', name: 'OpenAIModel' });
  expect(Object.keys((openai.structuredContent as { schema: { properties: object } }).schema.properties))
    .toEqual(expect.arrayContaining(['temperature', 'reasoningEffort']));
  expect((openai.structuredContent as { schema: { properties: object } }).schema.properties).not.toHaveProperty('messages');
  expect(vapiFetch).not.toHaveBeenCalled();
});

test('validates mode-specific inputs before calling a source', async () => {
  for (const args of [
    {}, { mode: 'wrong' }, { mode: 'search_docs' }, { mode: 'search_docs', query: '  ' },
    { mode: 'search_docs', query: 'test', topK: 21 }, { mode: 'ask_docs', query: 'test', topK: 8 },
    { mode: 'load_skill', name: '../example' }, { mode: 'get_api_schema', path: 'TransferPlan' },
    { mode: 'fetch_page', url: 'https://docs.vapi.ai.evil.test/reference' }, { mode: 'fetch_page', url: page, offset: -1 },
    { mode: 'fetch_page', url: 'https://test:password@docs.vapi.ai/reference' },
  ]) {
    expect({ args, isError: (await knowledge(args)).isError }).toEqual({ args, isError: true });
  }
  expect(globalThis.fetch).not.toHaveBeenCalled();
  expect(vapiFetch).not.toHaveBeenCalled();
});

const migrationNotice = (name: string) => ({
  type: 'text',
  text: `${name} is deprecated and will be removed after 2027-04-09. Use read_vapi instead.`,
});

test('deprecated names retain their arguments, defaults, and original payloads', async () => {
  const hit = { url: page, title: 'Transfers', excerpt: 'Set up the destination.' };
  docsResponse = { content: [{ type: 'text', text: 'Transfers' }], structuredContent: { results: [hit] } };
  const legacyDocs = await client.callTool({ name: 'ask_vapi_docs', arguments: { question: 'Transfers?' } });
  expect(legacyDocs.structuredContent).toEqual(docsResponse.structuredContent);
  expect(legacyDocs.content).toEqual([...docsResponse.content, migrationNotice('ask_vapi_docs')]);
  expect(calls).toEqual([{ name: 'searchDocs', arguments: { query: 'Transfers?', topK: 8 } }]);

  const catalog = await client.callTool({ name: 'search_skills' });
  expect(catalog.structuredContent).toMatchObject({ revision, total: 1, skills: [{ name: 'simulations' }] });
  expect((catalog.content as unknown[]).at(-1)).toEqual(migrationNotice('search_skills'));
  const skill = await client.callTool({ name: 'load_skill', arguments: { name: 'simulations' } });
  expect(skill.structuredContent).toMatchObject({ name: 'simulations', path: 'SKILL.md', content: skillContent });
  expect(skill.structuredContent).not.toHaveProperty('mode');
  expect(skill.content).toEqual([{ type: 'text', text: JSON.stringify(skill.structuredContent) }, migrationNotice('load_skill')]);

  const matches = await client.callTool({ name: 'get_api_schema', arguments: { search: 'transfer' } });
  expect(matches).toEqual({ content: [{ type: 'text', text: JSON.stringify({ matches: ['TransferPlan'], total: 1 }) }, migrationNotice('get_api_schema')] });
  const definition = await client.callTool({ name: 'get_api_schema', arguments: { name: 'TransferPlan', search: 'ignored' } });
  expect(definition).toEqual({ content: [{ type: 'text', text: JSON.stringify({ name: 'TransferPlan', schema, referencedSchemas: ['Target'] }) }, migrationNotice('get_api_schema')] });
  expect(vapiFetch).toHaveBeenCalledTimes(1);
});

test('notifies connected clients when the deprecated tools are disabled or restored', async () => {
  const legacy = ['ask_vapi_docs', 'get_api_schema', 'load_skill', 'search_skills'];
  expect(client.getServerCapabilities()?.tools?.listChanged).toBe(true);
  const listed = (await client.listTools()).tools;
  const initial = listed.filter(tool => legacy.includes(tool.name));
  expect(initial.map(tool => tool.name).sort()).toEqual(legacy);
  expect(listed.filter(tool => tool._meta?.['ai.vapi/deprecated']).map(tool => tool.name).sort()).toEqual(legacy);
  for (const tool of initial) {
    expect(tool.description).toMatch(/^DEPRECATED: use read_vapi instead\. Removed after 2027-04-09\./);
    expect(tool._meta?.['ai.vapi/deprecated']).toMatchObject({
      since: '2026-12-09', removeAfter: '2027-04-09', replacement: 'read_vapi', reason: expect.any(String),
    });
  }

  const nextNotification = () => new Promise<void>(resolve => {
    client.setNotificationHandler(ToolListChangedNotificationSchema, () => resolve());
  });
  const removed = nextNotification();
  registration.setLegacyKnowledgeToolsEnabled(false);
  await removed;
  const clean = (await client.listTools()).tools.map(tool => tool.name);
  expect(clean).toContain('read_vapi');
  expect(clean.filter(name => legacy.includes(name))).toEqual([]);
  expect((await client.callTool({ name: 'get_api_schema', arguments: {} })).isError).toBe(true);

  const restored = nextNotification();
  registration.setLegacyKnowledgeToolsEnabled(true);
  await restored;
  expect((await client.listTools()).tools.map(tool => tool.name).filter(name => legacy.includes(name)).sort()).toEqual(legacy);
  expect((await client.callTool({ name: 'get_api_schema', arguments: {} })).isError).toBeUndefined();
});
