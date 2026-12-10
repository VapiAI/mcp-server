import { describe, expect, jest, test } from '@jest/globals';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { callVapiDocs } from '../tools/read-vapi/modes/docs.js';

describe('Fern docs MCP proxy', () => {
  test.each([false, true])('preserves Fern content, sources, structured content and upstream isError=%s', async isError => {
    const upstream = new McpServer({ name: 'fern-fixture', version: '0' });
    const response = {
      content: [
        { type: 'text' as const, text: 'Hook guidance: https://docs.vapi.ai/assistants/hooks' },
        { type: 'resource_link' as const, name: 'Hooks', uri: 'https://docs.vapi.ai/assistants/hooks' },
      ],
      structuredContent: { passages: ['hook guidance'] }, isError,
    };
    const handler = jest.fn(async (_args: { query: string; topK: number }) => response);
    upstream.registerTool('searchDocs', { inputSchema: { query: z.string(), topK: z.number().int() } }, handler);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await upstream.connect(serverTransport);
    const close = jest.spyOn(clientTransport, 'close');
    try {
      expect(await callVapiDocs({ name: 'searchDocs', arguments: { query: 'How do hooks work?', topK: 3 } }, undefined, clientTransport)).toEqual(response);
      expect(handler.mock.calls[0][0]).toEqual({ query: 'How do hooks work?', topK: 3 });
      expect(close).toHaveBeenCalled();
    } finally {
      await upstream.close();
    }
  });

  test('closes the upstream connection on failure and cancellation', async () => {
    const upstream = new McpServer({ name: 'fern-fixture', version: '0' });
    const controller = new AbortController();
    upstream.registerTool('searchDocs', { inputSchema: { query: z.string(), topK: z.number() } }, async () => {
      controller.abort();
      return { content: [{ type: 'text', text: 'too late' }] };
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await upstream.connect(serverTransport);
    const close = jest.spyOn(clientTransport, 'close');
    try {
      await expect(callVapiDocs({ name: 'searchDocs', arguments: { query: 'Question', topK: 8 } }, controller.signal, clientTransport)).rejects.toThrow();
      expect(close).toHaveBeenCalled();
    } finally {
      await upstream.close();
    }
  });
});
