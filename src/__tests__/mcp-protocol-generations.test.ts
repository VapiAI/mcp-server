import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, jest, test } from '@jest/globals';
import { Client, type Tool } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { InMemoryTransport, McpServer } from '@modelcontextprotocol/server';
import type { VapiClient } from '@vapi-ai/server-sdk';
import { registerAllTools } from '../tools/index.js';

jest.setTimeout(30_000);

// tools/list as @modelcontextprotocol/sdk 1.32.2 served it, with callHealth on,
// from the stack base this migration sits on (AX-96). Frozen: it records the
// catalog before the SDK v2 migration (AX-100).
const sdkV1Catalog: Tool[] = JSON.parse(
  readFileSync(new URL('./fixtures/tools-list-sdk-v1.json', import.meta.url), 'utf8')
);
const callHealthTools = new Set([
  'list_goals', 'save_goal', 'get_goal_performance', 'list_goal_calls',
  'list_call_health_issues', 'get_call_health_issue', 'update_call_health_issue', 'get_call_goal_evaluation',
]);

// SDK v2 changes two fields on every tool, neither set by this package:
// inputSchema.$schema names draft 2020-12 (the dialect MCP specifies since
// 2025-11-25; no schema uses a draft-07-only keyword), and execution, whose
// only v1 value was taskSupport "forbidden", the default when absent.
// Everything else (names, descriptions, schemas, annotations, _meta) is unchanged.
function expectedV2Catalog({ callHealth }: { callHealth: boolean }) {
  return sdkV1Catalog
    .filter(tool => callHealth || !callHealthTools.has(tool.name))
    .map(({ execution, ...tool }) => {
      expect(execution).toEqual({ taskSupport: 'forbidden' });
      expect(tool.inputSchema.$schema).toBe('http://json-schema.org/draft-07/schema#');
      return { ...tool, inputSchema: { ...tool.inputSchema, $schema: 'https://json-schema.org/draft/2020-12/schema' } };
    });
}

async function listInProcess(callHealth: boolean) {
  const server = new McpServer({ name: 'parity-test-server', version: '0.0.0' });
  registerAllTools(server, {} as VapiClient, { callHealth });
  const client = new Client({ name: 'parity-test-client', version: '0.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    return (await client.listTools()).tools;
  } finally {
    await client.close();
  }
}

describe('tools/list across the SDK v2 migration', () => {
  test.each([false, true])('matches the SDK v1 catalog with callHealth=%s', async (callHealth) => {
    expect(await listInProcess(callHealth)).toEqual(expectedV2Catalog({ callHealth }));
  });
});

// Each protocol generation gets its own stdio process, as a real client does.
const generations = [
  { label: '2025-11-25 (initialize)', era: 'legacy', version: '2025-11-25', options: {} },
  {
    label: '2026-07-28 (server/discover)', era: 'modern', version: '2026-07-28',
    options: { versionNegotiation: { mode: { pin: '2026-07-28' as const } } },
  },
];

describe('stdio entry point serves both MCP protocol generations', () => {
  test.each(generations)('$label lists the catalog and calls tools', async ({ era, version, options }) => {
    const client = new Client({ name: 'protocol-generation-test', version: '0.0.0' }, options);
    const env: Record<string, string> = { ...process.env as Record<string, string>, VAPI_TOKEN: 'protocol-generation-test-token' };
    delete env.VAPI_MCP_CALL_HEALTH;
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: [join(process.cwd(), 'dist', 'index.js')], env, stderr: 'pipe',
    }));
    try {
      expect(client.getProtocolEra()).toBe(era);
      expect(client.getNegotiatedProtocolVersion()).toBe(version);

      const { tools, ...listResult } = await client.listTools();
      expect(tools).toEqual(expectedV2Catalog({ callHealth: false }));
      // Cache fields exist only on 2026-07-28. This package leaves the SDK
      // defaults, which tell clients not to cache or share the list.
      if (era === 'modern') {
        expect(listResult).toMatchObject({ ttlMs: 0, cacheScope: 'private' });
      } else {
        expect(listResult).not.toHaveProperty('ttlMs');
        expect(listResult).not.toHaveProperty('cacheScope');
      }

      // A successful call that needs no Vapi request.
      const schema = await client.callTool({ name: 'read_vapi', arguments: { mode: 'search_api_schema', tool: 'create_tool' } });
      expect(schema.isError).toBeUndefined();
      const [content] = schema.content as Array<{ type: string; text: string }>;
      expect(JSON.parse(content.text)).toEqual(expect.objectContaining({
        mode: 'search_api_schema', status: 'found', types: expect.arrayContaining([expect.objectContaining({ type: 'apiRequest' })]),
      }));

      // Validation failures stay tool results with the package's own format.
      const invalid = await client.callTool({ name: 'get_tool', arguments: { toolId: 'not-a-uuid' } });
      expect(invalid.isError).toBe(true);
      expect(invalid.structuredContent).toEqual({ validationError: expect.objectContaining({
        code: 'INVALID_ARGUMENTS', tool: 'get_tool', issues: [expect.objectContaining({ path: 'toolId' })],
      }) });

      // SDK v2 answers an unknown tool with JSON-RPC -32602 on both
      // generations; SDK v1 returned an isError result.
      await expect(client.callTool({ name: 'not_a_tool', arguments: {} }))
        .rejects.toMatchObject({ code: -32602 });
    } finally {
      await client.close();
    }
  });
});
