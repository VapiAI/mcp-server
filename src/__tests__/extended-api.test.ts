import { afterAll, beforeAll, describe, expect, jest, test } from '@jest/globals';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { VapiClient, VapiError } from '@vapi-ai/server-sdk';
import { z } from 'zod';
import { extendedApiRequest } from '../tools/extended-api.js';
import { callHealthAvailability, registerAllTools, resolveCallHealth } from '../tools/index.js';
import { readOnly, updates } from '../tools/annotations.js';
import { createSuccessResponse } from '../tools/utils.js';
import { registerValidatedTool } from '../tools/validation.js';

type Recorded = { method?: string; url: string; body?: string; headers: Record<string, string> };

function stubClient(respond: (request: Recorded) => Response | Promise<Response>) {
  const requests: Recorded[] = [];
  const fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = {
      method: init?.method,
      url: String(input),
      body: typeof init?.body === 'string' ? init.body : undefined,
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
    };
    requests.push(request);
    return respond(request);
  });
  // maxRetries stays at the SDK default (2) so the tests show writes opting out.
  const vapi = new VapiClient({ token: 'synthetic-token', baseUrl: 'https://api.vapi.test/', fetch });
  return { vapi, requests };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('extendedApiRequest', () => {
  test('builds the URL, query, body and headers through the SDK client', async () => {
    const { vapi, requests } = stubClient(() => json({ ok: true }));
    const result = await extendedApiRequest<{ ok: boolean }>(vapi, {
      method: 'POST',
      path: '/assistant/a%2Fb/goal',
      query: { assistantIds: ['one', 'two'], limit: 20, skipped: undefined },
      body: { succeedsWhen: 'Booked' },
      headers: { 'Idempotency-Key': 'key-1' },
      maxRetries: 0,
    });
    expect(result).toEqual({ ok: true });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toEqual(expect.objectContaining({
      method: 'POST',
      url: 'https://api.vapi.test/assistant/a%2Fb/goal?assistantIds=one&assistantIds=two&limit=20',
      body: JSON.stringify({ succeedsWhen: 'Booked' }),
    }));
    expect(requests[0].headers).toEqual(expect.objectContaining({
      authorization: 'Bearer synthetic-token',
      'content-type': 'application/json',
      'idempotency-key': 'key-1',
    }));
  });

  test('throws a VapiError with the status, and writes with maxRetries 0 are sent once', async () => {
    const { vapi, requests } = stubClient(() => json({ message: 'conflict' }, 503));
    const error = await extendedApiRequest(vapi, { method: 'PUT', path: '/x', body: {}, maxRetries: 0 })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(VapiError);
    expect(error).toEqual(expect.objectContaining({ statusCode: 503, body: { message: 'conflict' } }));
    expect((error as VapiError).rawResponse?.status).toBe(503);
    expect(requests).toHaveLength(1);
  });

  test('returns undefined for an empty success body', async () => {
    const { vapi } = stubClient(() => new Response(null, { status: 204 }));
    await expect(extendedApiRequest(vapi, { method: 'GET', path: '/x' })).resolves.toBeUndefined();
  });
});

describe('tool errors from extended routes', () => {
  let client: Client;
  let server: McpServer;
  let next: Response | Error;

  beforeAll(async () => {
    const { vapi } = stubClient(() => {
      if (next instanceof Error) throw next;
      return next;
    });
    server = new McpServer({ name: 'extended-errors', version: 'test' });
    registerValidatedTool(server, 'write_thing', {
      description: 'Test write',
      inputSchema: z.object({ key: z.string() }).strict(),
      annotations: updates('Write thing'),
      recovery: params => ({ 409: 'Re-read the thing first.', uncertain: `Retry with key ${params.key}.` }),
    }, async () => createSuccessResponse(await extendedApiRequest(vapi, {
      method: 'PATCH', path: '/thing', body: {}, maxRetries: 0,
    })));
    registerValidatedTool(server, 'read_thing', {
      description: 'Test read',
      inputSchema: z.object({}).strict(),
      annotations: readOnly('Read thing'),
      recovery: { 404: 'The thing is not enabled.' },
    }, async () => createSuccessResponse(await extendedApiRequest(vapi, { method: 'GET', path: '/thing' })));
    client = new Client({ name: 'extended-errors-client', version: 'test' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
  });

  afterAll(async () => {
    await client.close();
    await server.close();
  });

  test('uses the tool recovery for a matching status', async () => {
    next = json({ message: 'upstream detail customer-secret' }, 409);
    const result = await client.callTool({ name: 'write_thing', arguments: { key: 'k1' } });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toEqual({ error: expect.objectContaining({
      source: 'vapi_api', status: 409, outcome: 'failed', recovery: 'Re-read the thing first.',
    }) });
    expect(JSON.stringify(result)).not.toContain('customer-secret');
  });

  test('uses the uncertain recovery, built from the arguments, when a write loses its response', async () => {
    next = new TypeError('socket hang up');
    const result = await client.callTool({ name: 'write_thing', arguments: { key: 'k2' } });
    expect(result.structuredContent).toEqual({ error: expect.objectContaining({
      outcome: 'uncertain', recovery: 'Retry with key k2.',
    }) });
    expect((result.content as Array<{ text: string }>)[0].text)
      .toContain('The request may have reached Vapi. Retry with key k2.');
  });

  test('keeps the generic recovery for statuses the tool does not name', async () => {
    next = json({}, 403);
    const result = await client.callTool({ name: 'read_thing', arguments: {} });
    expect(result.structuredContent).toEqual({ error: expect.objectContaining({
      status: 403, recovery: 'Check that the credentials have permission for this operation.',
    }) });
    next = json({}, 404);
    const notFound = await client.callTool({ name: 'read_thing', arguments: {} });
    expect(notFound.structuredContent).toEqual({ error: expect.objectContaining({
      status: 404, recovery: 'The thing is not enabled.',
    }) });
  });
});

describe('goal and Call Health options', () => {
  async function listToolNames(options?: Parameters<typeof registerAllTools>[2]) {
    const server = new McpServer({ name: 'call-health-option', version: 'test' });
    registerAllTools(server, {} as VapiClient, options);
    const client = new Client({ name: 'call-health-option-client', version: 'test' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    try {
      return (await client.listTools()).tools.map(tool => tool.name).sort();
    } finally {
      await client.close();
      await server.close();
    }
  }

  test('leaves the default catalogue unchanged when both are false or absent', async () => {
    const defaults = await listToolNames();
    expect(defaults).toHaveLength(30);
    expect(await listToolNames({ goalWrites: false, callHealth: false })).toEqual(defaults);
  });
});

describe('callHealthAvailability', () => {
  const NONE = { goalWrites: false, callHealth: false };
  const AVAILABILITY_URL = 'https://api.vapi.test/call-health/availability';

  test.each([
    [{ goals: true, callHealth: true }, { goalWrites: true, callHealth: true }],
    [{ goals: true, callHealth: false }, { goalWrites: true, callHealth: false }],
    [{ goals: false, callHealth: true }, { goalWrites: false, callHealth: true }],
  ])('answers %j from one GET', async (body, expected) => {
    const { vapi, requests } = stubClient(() => json(body));
    expect(await callHealthAvailability(vapi)).toEqual(expected);
    expect(requests).toEqual([expect.objectContaining({ method: 'GET', url: AVAILABILITY_URL })]);
  });

  test.each([401, 404, 503])('answers false on HTTP %i and does not retry', async (status) => {
    const { vapi, requests } = stubClient(() => json({ message: 'refused' }, status));
    expect(await callHealthAvailability(vapi)).toEqual(NONE);
    expect(requests).toHaveLength(1);
  });

  test.each([{ goals: 'yes', callHealth: true }, { goals: true }])('answers false for both from the malformed body %j', async (body) => {
    const { vapi } = stubClient(() => json(body));
    expect(await callHealthAvailability(vapi)).toEqual(NONE);
  });

  test('answers false when the request fails', async () => {
    const { vapi } = stubClient(() => { throw new TypeError('fetch failed'); });
    expect(await callHealthAvailability(vapi)).toEqual(NONE);
  });

  test('answers false when the API does not respond within the timeout', async () => {
    jest.useFakeTimers();
    try {
      // Like a real fetch, it settles only when the SDK aborts it.
      const fetch = (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        });
      const vapi = new VapiClient({ token: 'synthetic-token', baseUrl: 'https://api.vapi.test/', fetch });
      const answer = callHealthAvailability(vapi);
      await jest.advanceTimersByTimeAsync(5_000);
      expect(await answer).toEqual(NONE);
    } finally {
      jest.useRealTimers();
    }
  });

  test('answers false when the response body stalls after the headers', async () => {
    jest.useFakeTimers();
    try {
      // Like a real fetch, the body errors only when the request is aborted.
      const fetch = async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = new ReadableStream<Uint8Array>({
          start(stream) {
            stream.enqueue(new TextEncoder().encode('{"goals":'));
            init?.signal?.addEventListener('abort', () => stream.error(init.signal?.reason));
          },
        });
        return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
      };
      const vapi = new VapiClient({ token: 'synthetic-token', baseUrl: 'https://api.vapi.test/', fetch });
      const answer = callHealthAvailability(vapi);
      await jest.advanceTimersByTimeAsync(5_000);
      expect(await answer).toEqual(NONE);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('resolveCallHealth', () => {
  test.each<[string, boolean]>([['true', true], ['false', false]])(
    'VAPI_MCP_CALL_HEALTH=%s decides both without a request',
    async (setting, expected) => {
      const { vapi, requests } = stubClient(() => json({ goals: !expected, callHealth: !expected }));
      expect(await resolveCallHealth(vapi, setting)).toEqual({ goalWrites: expected, callHealth: expected });
      expect(requests).toHaveLength(0);
    }
  );

  test('asks the API when VAPI_MCP_CALL_HEALTH is unset', async () => {
    const { vapi, requests } = stubClient(() => json({ goals: true, callHealth: false }));
    expect(await resolveCallHealth(vapi, undefined)).toEqual({ goalWrites: true, callHealth: false });
    expect(requests).toHaveLength(1);
  });
});
