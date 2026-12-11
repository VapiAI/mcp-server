import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { CallToolRequestSchema, type CallToolResult } from '@modelcontextprotocol/sdk/types.js';

/** `_meta` key on the result of a call to a removed tool. The hosted server's telemetry reads it. */
export const REMOVED_META_KEY = 'ai.vapi/removed';

export type RemovedTool = {
  /** YYYY-MM-DD of the release that removed the tool. */
  removedOn?: string;
  /** Tool to call instead, if there is one. */
  replacement?: string;
  /** How to do the same thing now, in a sentence or two. */
  migration: string;
};

// Tombstones for removed tools. Clients with a stale tool list, permission
// allowlists and scripts keep calling a name after it is gone, so the name
// returns guidance instead of a bare "not found". Add an entry when a tool is
// removed after its deprecation window, and delete it 90 days later. A name
// here must not also be registered: the tombstone would hide the tool.
export const removedTools: Readonly<Record<string, RemovedTool>> = {
  ask_vapi_docs: {
    replacement: 'read_vapi',
    migration: 'Pass mode "search_docs" and move question to query.',
  },
  search_skills: {
    replacement: 'read_vapi',
    migration: 'Pass mode "search_skills" with your query.',
  },
  load_skill: {
    replacement: 'read_vapi',
    migration: 'Pass mode "load_skill" with the skill name and optional path.',
  },
  get_api_schema: {
    replacement: 'read_vapi',
    migration: 'Use mode "search_api_schema" to find schemas or mode "get_api_schema" to read one by name.',
  },
};

export function removedToolResult(name: string, removed: RemovedTool): CallToolResult {
  const { removedOn, replacement, migration } = removed;
  return {
    isError: true,
    content: [{
      type: 'text',
      text: `${name} was removed${removedOn ? ` on ${removedOn}` : ''}. ${replacement ? `Use ${replacement} instead. ` : ''}${migration}`,
    }],
    _meta: { [REMOVED_META_KEY]: { ...(removedOn ? { removedOn } : {}), ...(replacement ? { replacement } : {}) } },
  };
}

type RequestHandler = (request: unknown, extra: unknown) => Promise<unknown>;

/**
 * Answers calls to removed tool names with their tombstone. Tombstones are not
 * registered, so they never appear in tools/list, and other unknown names keep
 * the SDK's own "not found" error. Call after the server's tools are registered.
 */
export function interceptRemovedToolCalls(
  server: McpServer,
  registry: Readonly<Record<string, RemovedTool>> = removedTools
): void {
  // McpServer answers an unknown name inside its own tools/call handler and has
  // no hook for it, so wrap that handler. It is installed on the first tool
  // registration. Protocol keeps it in a private map; the SDK version is
  // pinned, and the tests fail if this lookup stops finding it.
  const handlers = (server.server as unknown as { _requestHandlers?: Map<string, RequestHandler> })._requestHandlers;
  const callTool = handlers?.get('tools/call');
  if (!callTool) throw new Error('Register tools before intercepting calls to removed tools.');
  server.server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const { name } = request.params;
    if (Object.prototype.hasOwnProperty.call(registry, name)) return removedToolResult(name, registry[name]);
    return await callTool(request, extra) as CallToolResult;
  });
}
