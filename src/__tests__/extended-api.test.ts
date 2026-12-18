import { afterAll, beforeAll, describe, expect, jest, test } from '@jest/globals';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { VapiClient, VapiError } from '@vapi-ai/server-sdk';
import { z } from 'zod';
import { extendedApiRequest } from '../tools/extended-api.js';
import { registerAllTools } from '../tools/index.js';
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

  test('sends a DELETE without a body, once with maxRetries 0', async () => {
    const { vapi, requests } = stubClient(() => json({ id: 'lock-1', deleted: true }));
    const result = await extendedApiRequest(vapi, { method: 'DELETE', path: '/call-health/configuration-lock/lock-1', maxRetries: 0 });
    expect(result).toEqual({ id: 'lock-1', deleted: true });
    expect(requests).toEqual([expect.objectContaining({
      method: 'DELETE', url: 'https://api.vapi.test/call-health/configuration-lock/lock-1', body: undefined,
    })]);
    expect(requests[0].headers['content-type']).toBeUndefined();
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

describe('callHealth option', () => {
  async function listToolNames(options?: { callHealth?: boolean }) {
    const server = new McpServer({ name: 'call-health-option', version: 'test' });
    registerAllTools(server, {} as VapiClient, options);
    const client = new Client({ name: 'call-health-option-client', version: 'test' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    try {
      const response = await client.listTools();
      if (options?.callHealth) {
        // The 18 improvement and constraint tools add about 18 KB (OBS-331).
        const currentTools = response.tools.filter(tool => !tool._meta?.['ai.vapi/deprecated']);
        expect(Buffer.byteLength(JSON.stringify({ ...response, tools: currentTools }), 'utf8')).toBeLessThanOrEqual(92 * 1024);
        expect(Buffer.byteLength(JSON.stringify(response), 'utf8')).toBeLessThanOrEqual(96 * 1024);
      }
      return response.tools.map(tool => tool.name).sort();
    } finally {
      await client.close();
      await server.close();
    }
  }

  test('leaves the default catalogue unchanged unless callHealth is true', async () => {
    const defaults = await listToolNames();
    expect(defaults).toHaveLength(32);
    expect(await listToolNames({ callHealth: false })).toEqual(defaults);
    expect(await listToolNames({ callHealth: true })).toHaveLength(defaults.length + 8 + 18);
  });
});
