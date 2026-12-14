import type { McpServer, CallToolResult } from '@modelcontextprotocol/server';

/** `_meta` key on the result of a call to a removed tool. The hosted server's telemetry reads it. */
export const REMOVED_META_KEY = 'ai.vapi/removed';

export type RemovedTool = {
  /** YYYY-MM-DD of the release that removed the tool. */
  removedOn: string;
  /** Tool to call instead, if there is one. */
  replacement?: string;
  /** How to do the same thing now, in a sentence or two. */
  migration: string;
};

/** A tool parameter removed after its deprecation window; declared on the tool's registration. */
export type RemovedParameter = {
  /** YYYY-MM-DD of the release that removed the parameter. */
  removedOn: string;
  /** Parameter to send instead, if there is one. */
  replacement?: string;
  /** Optional extra guidance, such as how the replacement's value differs. */
  migration?: string;
};

// Tombstones for removed tools. Clients with a stale tool list, permission
// allowlists and scripts keep calling a name after it is gone, so the name
// returns guidance instead of a bare "not found". Add an entry when a tool is
// removed after its deprecation window, and delete it 90 days later. A name
// here must not also be registered: the tombstone would hide the tool.
export const removedTools: Readonly<Record<string, RemovedTool>> = {};

export function removedToolResult(name: string, removed: RemovedTool): CallToolResult {
  const { removedOn, replacement, migration } = removed;
  return {
    isError: true,
    content: [{
      type: 'text',
      text: `${name} was removed on ${removedOn}. ${replacement ? `Use ${replacement} instead. ` : ''}${migration}`,
    }],
    _meta: { [REMOVED_META_KEY]: { removedOn, ...(replacement ? { replacement } : {}) } },
  };
}

/**
 * Answers calls to removed tool names with their tombstone. Tombstones are not
 * registered, so they never appear in tools/list, and other unknown names keep
 * the SDK's own "not found" error. Returns a function that removes the hook.
 */
export function interceptRemovedToolCalls(
  server: McpServer,
  registry: Readonly<Record<string, RemovedTool>> = removedTools
): () => void {
  // McpServer answers an unknown name inside its own tools/call handler and has
  // no hook for it. Request middleware runs before that handler, whether it is
  // installed before or after the tools are registered, so a removed name is
  // answered here and every other call passes through unchanged. The SDK marks
  // `use` experimental; the version is pinned and the tests cover this path.
  return server.server.use('tools/call', (request, ctx, next) => {
    // Middleware sees params before the SDK validates them.
    const name = (request.params as { name?: unknown } | undefined)?.name;
    if (typeof name === 'string' && Object.prototype.hasOwnProperty.call(registry, name)) {
      return removedToolResult(name, registry[name]);
    }
    return next(request, ctx);
  });
}
