import { afterAll, beforeAll, describe, expect, jest, test } from '@jest/globals';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { createVapiClient } from '../client.js';
import { registerAssistantTools } from '../tools/assistant.js';
import { registerToolTools } from '../tools/tool.js';
import { parseToolResponse } from '../utils/response.js';
import { registerCallTools } from '../tools/call.js';
import { registerPhoneNumberTools } from '../tools/phone-number.js';
import { registerKnowledgeTool } from '../tools/read-vapi/index.js';
import { PublicSkills } from '../tools/read-vapi/modes/skills.js';
import { withToolErrorHandling } from '../tools/utils.js';

const upstreamBody = JSON.stringify({
  message: 'synthetic error with customer-secret-123',
  customer: { phoneNumber: '+15555550199' },
});

describe('execution error semantics across the MCP and Vapi SDK boundary', () => {
  let baseUrl: string;
  let mcpServer: McpServer;
  let client: Client;
  let requests: Array<{ method: string | undefined; path: string | undefined }>;
  let nextResponse:
    | { status?: number; dropConnection?: boolean; timeout?: boolean; body?: string }
    | undefined;

  beforeAll(async () => {
    requests = [];
    const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const requestUrl = new URL(String(input));
      requests.push({ method: init?.method, path: `${requestUrl.pathname}${requestUrl.search}` });
      const behavior = nextResponse;
      nextResponse = undefined;
      if (behavior?.timeout) {
        await new Promise<void>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('timeout'), { name: 'AbortError' })), { once: true });
        });
      }
      if (behavior?.dropConnection) {
        throw new TypeError('Authorization: Bearer SEEDED_SECRET');
      }
      const body = behavior?.status !== undefined && behavior.status >= 400
        ? behavior.body ?? upstreamBody
        : '[]';
      return new Response(body, {
        status: behavior?.status ?? 200,
        statusText: 'upstream-status-canary',
        headers: {
          'content-type': 'application/json',
          'x-request-id': 'req-synthetic-123',
          'retry-after': '7',
          'x-upstream-debug': 'upstream-header-canary',
        },
      });
    };
    baseUrl = 'https://api.vapi.test';

    const vapi = createVapiClient('synthetic-token', {
      baseUrl,
      fetch,
      maxRetries: 0,
      timeoutInSeconds: 0.05,
    });
    mcpServer = new McpServer({ name: 'error-test-server', version: 'test' });
    registerCallTools(mcpServer, vapi);
    registerAssistantTools(mcpServer, vapi);
    registerPhoneNumberTools(mcpServer, vapi);
    registerToolTools(mcpServer, vapi);
    registerKnowledgeTool(mcpServer, vapi, new PublicSkills());
    mcpServer.registerTool('result_passthrough', { inputSchema: {} }, withToolErrorHandling((_args, extra) => ({
      content: [{ type: 'image', data: 'AA==', mimeType: 'image/png' }],
      structuredContent: { contextReceived: extra.signal instanceof AbortSignal },
      _meta: { fixture: true },
    })));
    mcpServer.registerTool('synchronous_failure', { inputSchema: {} }, withToolErrorHandling(() => {
      throw new Error('Authorization: Bearer SEEDED_SECRET');
    }, { tool: 'synchronous_failure' }));
    client = new Client({ name: 'error-test-client', version: 'test' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await mcpServer.connect(serverTransport);
    await client.connect(clientTransport);
  });

  const callTool = (params: { name: string; arguments: Record<string, unknown> }) =>
    client.callTool(params, undefined, { timeout: 1_000 });

  afterAll(async () => {
    await client.close();
    await mcpServer.close();
  });

  test.each<[number, string, string]>([
    [400, 'HTTP_BAD_REQUEST', 'Correct the request before trying again.'],
    [401, 'HTTP_UNAUTHORIZED', 'Check the Vapi credentials and authorize again.'],
    [403, 'HTTP_FORBIDDEN', 'Check that the credentials have permission for this operation.'],
    [404, 'HTTP_NOT_FOUND', 'Check the resource ID and connected account.'],
    [429, 'HTTP_RATE_LIMITED', 'Wait for the indicated retry delay before trying again.'],
    [503, 'HTTP_UPSTREAM_UNAVAILABLE', 'Retry the read later.'],
  ])('returns explicit %i failure semantics through the MCP client', async (status, code, recovery) => {
    nextResponse = { status };
    const before = requests.length;
    const result = await callTool({ name: 'list_calls', arguments: {} });

    expect(requests).toHaveLength(before + 1);
    expect(requests[before]).toEqual({ method: 'GET', path: '/call?limit=11' });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toEqual({
      error: expect.objectContaining({
        source: 'vapi_api',
        code,
        status,
        tool: 'list_calls',
        outcome: 'failed',
        recovery,
      }),
    });
    // Only 400 and 422 messages are returned, and never other body fields.
    if (status !== 400) expect(JSON.stringify(result)).not.toContain('customer-secret-123');
    expect(JSON.stringify(result)).not.toContain('+15555550199');
    expect(JSON.stringify(result)).not.toContain(upstreamBody);
  });

  test('preserves only allowlisted retry and correlation headers', async () => {
    nextResponse = { status: 429 };
    const before = requests.length;
    const result = await callTool({ name: 'list_calls', arguments: {} });

    expect(requests).toHaveLength(before + 1);
    expect(result.structuredContent).toEqual({
      error: expect.objectContaining({
        status: 429,
        retryAfterMs: 7000,
        requestId: 'req-synthetic-123',
      }),
    });
  });

  test.each<[string, NonNullable<typeof nextResponse>]>([
    ['HTTP 503', { status: 503 }],
    ['HTTP 429', { status: 429 }],
    ['a transport failure', { dropConnection: true }],
    ['a timeout', { timeout: true }],
  ])('marks create_call outcome uncertain after %s', async (_label, behavior) => {
    nextResponse = behavior;
    const before = requests.length;
    const result = await callTool({
      name: 'create_call',
      arguments: { customer: { number: '+15555550100' } },
    });

    expect(requests).toHaveLength(before + 1);
    expect(requests[before]?.method).toBe('POST');
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toEqual({
      error: expect.objectContaining({
        tool: 'create_call',
        outcome: 'uncertain',
        recovery: 'Call creation outcome is unknown after one request. Check Vapi call history before retrying.' +
          (behavior.status === 429 ? ' Observe the indicated retry delay.' : ''),
      }),
    });
    if (behavior.timeout) {
      expect(result.structuredContent).toEqual({
        error: expect.objectContaining({ code: 'UPSTREAM_TIMEOUT', source: 'transport' }),
      });
    }
    expect(JSON.stringify(result)).not.toContain('customer-secret-123');
  });

  test.each<[number, string | string[], string[], object[]]>([
    [400, 'Phone number with ID 9fd4c19 not found', ['The phone number was not found. Check the phoneNumberId and connected account.'], [
      { path: '$', message: 'Phone number with ID 9fd4c19 not found' },
    ]],
    [422, ['assistant.voice.voiceId must be one of: alloy, echo', 'Missing credential: provider-key-123', 'Unrecognized detail'], [
      'Check the voiceId supported by the selected voice provider.',
      'Check that the required provider credential is configured in Vapi.',
    ], [
      { path: 'assistant.voice.voiceId', message: 'must be one of: alloy, echo' },
      { path: '$', message: 'Missing credential: [REDACTED]' },
      { path: '$', message: 'Unrecognized detail' },
    ]],
  ])('returns redacted diagnostics for an HTTP %i rejection', async (status, message, details, validationIssues) => {
    nextResponse = { status, body: JSON.stringify({ message }) };
    const result = await callTool({ name: 'create_call', arguments: { customer: { number: '+15555550100' } } });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toEqual({
      error: expect.objectContaining({ status, outcome: 'failed', details, validation: 'sanitized', validationIssues }),
    });
    expect(parseToolResponse(result)).toEqual({ error: expect.stringContaining(details.join(' ')) });
    expect(JSON.stringify(result)).not.toContain('provider-key-123');
  });

  test('returns field-level validation for a rejected assistant create', async () => {
    nextResponse = { status: 400, body: JSON.stringify({
      message: [
        "Voice Alex not found for provider inworld. Available voices: Diego, Lupita",
        'model.messages.0.content must be a string',
        'Authorization: Bearer upstream-secret',
      ],
      debug: 'upstream-body-canary',
    }) };
    const before = requests.length;
    const result = await callTool({
      name: 'create_assistant',
      arguments: { name: 'assistant-canary', voice: { provider: 'inworld', voiceId: 'Alex' } },
    });
    expect(requests.slice(before)).toEqual([{ method: 'POST', path: '/assistant' }]);
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toEqual({
      error: expect.objectContaining({
        status: 400,
        validation: 'sanitized',
        validationIssues: [
          { path: '$', message: 'Voice Alex not found for provider inworld. Available voices: Diego, Lupita' },
          { path: 'model.messages.0.content', message: 'must be a string' },
          { path: '$', message: 'Authorization: [REDACTED] [REDACTED]' },
        ],
      }),
    });
    expect(parseToolResponse(result)).toEqual({
      error: expect.stringContaining('\nVapi validation details:\n- $: Voice Alex not found'),
    });
    expect(JSON.stringify(result)).not.toMatch(/upstream-secret|upstream-body-canary/);
  });

  test.each<[number, { error?: string; message?: string | string[] }]>([
    [400, { error: 'Bad Request' }],
    [400, { message: 'Bad Request.' }],
    [422, { message: ['Unprocessable Entity', 'Validation failed'] }],
  ])('reports an HTTP %i with only a generic message as opaque', async (status, body) => {
    nextResponse = { status, body: JSON.stringify(body) };
    const result = await callTool({ name: 'list_calls', arguments: {} });
    expect(result.structuredContent).toEqual({ error: expect.objectContaining({ status, validation: 'opaque' }) });
    expect(result.structuredContent).not.toHaveProperty('error.validationIssues');
  });

  test('caps useful upstream feedback and skips repeated or oversized messages', async () => {
    nextResponse = { status: 400, body: JSON.stringify({ message: [
      'Bad Request',
      'voice.voiceId Check the selected voice.',
      'voice.voiceId Check the selected voice.',
      'name ' + 'x'.repeat(5000),
      'name ' + 'y'.repeat(500),
      'firstMessage Choose a shorter opening message.',
      'model.provider Choose a supported provider.',
    ] }) };
    const result = await callTool({ name: 'list_calls', arguments: {} });
    expect(result.structuredContent).toEqual({
      error: expect.objectContaining({ validation: 'sanitized', validationIssues: [
        { path: 'voice.voiceId', message: 'Check the selected voice.' },
        { path: 'name', message: 'y'.repeat(294) + '…' },
        { path: 'firstMessage', message: 'Choose a shorter opening message.' },
      ] }),
    });
    expect(parseToolResponse(result)).toEqual({
      error: expect.not.stringContaining('Choose a supported provider.'),
    });
  });

  test.each([
    ['update_assistant', 'assistantId', '/assistant'],
    ['update_phone_number', 'phoneNumberId', '/phone-number'],
    ['update_tool', 'toolId', '/tool'],
  ])('reports a failed prerequisite read for %s without an uncertain write', async (name, idField, route) => {
    const id = 'a01f7e8a-9511-435a-b7f6-684068039bed';
    nextResponse = { status: 503 };
    const before = requests.length;
    const args = name === 'update_phone_number' ? { phoneNumberId: id, assistantId: id } : { [idField]: id };
    const result = await callTool({ name, arguments: args });

    expect(requests.slice(before)).toEqual([{ method: 'GET', path: route + '/' + id }]);
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toEqual({
      error: expect.objectContaining({ tool: name, outcome: 'failed', recovery: 'Retry the read later.' }),
    });
  });

  test('sanitizes schema fetch failures through a real MCP client and SDK', async () => {
    nextResponse = { dropConnection: true };
    const before = requests.length;
    const result = await callTool({ name: 'read_vapi', arguments: { mode: 'search_api_schema', query: 'call' } });
    expect(requests).toHaveLength(before + 1);
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toEqual({ error: expect.objectContaining({ tool: 'read_vapi', outcome: 'failed' }) });
    expect(JSON.stringify(result)).not.toContain('SEEDED_SECRET');
  });

  test.each<[number, string, string]>([
    [401, 'HTTP_UNAUTHORIZED', 'Check the Vapi credentials and authorize again.'],
    [429, 'HTTP_RATE_LIMITED', 'Wait for the indicated retry delay before trying again.'],
  ])('keeps the status of a %i schema fetch failure', async (status, code, recovery) => {
    nextResponse = { status };
    const before = requests.length;
    const result = await callTool({ name: 'read_vapi', arguments: { mode: 'search_api_schema', query: 'call' } });

    expect(requests.slice(before)).toEqual([{ method: 'GET', path: '/api-json' }]);
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toEqual({
      error: expect.objectContaining({
        source: 'vapi_api',
        code,
        status,
        tool: 'read_vapi',
        outcome: 'failed',
        recovery,
        retryAfterMs: 7000,
        requestId: 'req-synthetic-123',
      }),
    });
    expect(JSON.stringify(result)).not.toContain('customer-secret-123');
  });

  test('keeps raw upstream response text and headers out of package diagnostics', async () => {
    nextResponse = { status: 403 };
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const result = await callTool({
        name: 'get_assistant',
        arguments: { assistantId: 'a01f7e8a-9511-435a-b7f6-684068039bed' },
      });

      expect(result.isError).toBe(true);
      expect(log).toHaveBeenCalled();
      expect(JSON.stringify({ result, logs: log.mock.calls })).not.toMatch(/canary|customer-secret|15555550199/);
    } finally {
      log.mockRestore();
    }
  });

  test('keeps ordinary successful MCP results successful', async () => {
    nextResponse = { status: 200 };
    const before = requests.length;
    const result = await callTool({ name: 'list_calls', arguments: {} });

    expect(requests).toHaveLength(before + 1);
    expect(result.isError).not.toBe(true);
    expect(result.content).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: 'text' })])
    );
  });

  test('preserves SDK content variants, metadata and request context through the wrapper', async () => {
    const result = await callTool({ name: 'result_passthrough', arguments: {} });
    expect(result.content).toEqual([{ type: 'image', data: 'AA==', mimeType: 'image/png' }]);
    expect(result.structuredContent).toEqual({ contextReceived: true });
    expect(result._meta).toEqual({ fixture: true });
  });

  test('sanitizes synchronous failures at the shared boundary', async () => {
    const result = await callTool({ name: 'synchronous_failure', arguments: {} });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toEqual({ error: expect.objectContaining({ tool: 'synchronous_failure' }) });
    expect(JSON.stringify(result)).not.toContain('SEEDED_SECRET');
  });
});
