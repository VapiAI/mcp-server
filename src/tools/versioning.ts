import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { z } from 'zod';

// Tool names and parameters are public API: clients hard-code them in
// permission allowlists, saved prompts and scripts, and MCP has no per-tool
// version or deprecated field. A deprecation is marked where models look (the
// description and the call result) and where code looks (`_meta` and JSON
// Schema). The hosted server's telemetry reads these exact keys.

/** `_meta` key on a deprecated tool's definition in tools/list. */
export const DEPRECATED_META_KEY = 'ai.vapi/deprecated';

/** A deprecation must stay in place at least this long after it ships. */
export const MIN_DEPRECATION_DAYS = 90;

export type ToolDeprecation = {
  /** YYYY-MM-DD of the first release that marks the tool deprecated. */
  since: string;
  /** YYYY-MM-DD after which the tool may be removed. */
  removeAfter: string;
  /** Tool to call instead, if there is one. */
  replacement?: string;
  /** Optional, one sentence. */
  reason?: string;
};

export type ParameterDeprecation = {
  /** Parameter to send instead, if there is one. */
  replacement?: string;
};

/** Every deprecated tool and parameter description starts with this. */
export const DEPRECATED_PREFIX = 'DEPRECATED:';

const DAY_MS = 86_400_000;

function parseDate(value: string, field: string, tool: string): number {
  const time = Date.parse(`${value}T00:00:00Z`);
  // Reject non-dates and impossible dates such as 2027-02-30.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== value) {
    throw new Error(`Deprecation of ${tool}: ${field} must be a YYYY-MM-DD date.`);
  }
  return time;
}

function checkToolDeprecation(name: string, deprecation: ToolDeprecation): void {
  const since = parseDate(deprecation.since, 'since', name);
  const removeAfter = parseDate(deprecation.removeAfter, 'removeAfter', name);
  if (removeAfter - since < MIN_DEPRECATION_DAYS * DAY_MS) {
    throw new Error(`Deprecation of ${name}: removeAfter must be at least ${MIN_DEPRECATION_DAYS} days after since.`);
  }
  if (deprecation.replacement === name) {
    throw new Error(`Deprecation of ${name}: a tool cannot replace itself.`);
  }
}

/**
 * Marks a tool definition deprecated: prefixes its description and adds
 * `_meta["ai.vapi/deprecated"]`. Pair it with {@link withDeprecationNotice} on
 * the handler. `registerValidatedTool` applies both from its `deprecated`
 * option; call these directly only for tools registered with the SDK.
 */
export function deprecateTool<Config extends { description?: string; _meta?: Record<string, unknown> }>(
  name: string,
  config: Config,
  deprecation: ToolDeprecation
): Config {
  checkToolDeprecation(name, deprecation);
  const { since, removeAfter, replacement, reason } = deprecation;
  const notice = `${DEPRECATED_PREFIX} ${replacement ? `use ${replacement} instead` : 'no replacement'}. Removed after ${removeAfter}.`;
  return {
    ...config,
    description: [notice, reason, config.description].filter(Boolean).join(' '),
    _meta: {
      ...config._meta,
      [DEPRECATED_META_KEY]: {
        since,
        removeAfter,
        ...(replacement ? { replacement } : {}),
        ...(reason ? { reason } : {}),
      },
    },
  };
}

/** Text appended to every result of a deprecated tool, so the model switches on its next turn. */
export function deprecationNotice(name: string, deprecation: ToolDeprecation): string {
  return `${name} is deprecated and will be removed after ${deprecation.removeAfter}. ` +
    (deprecation.replacement ? `Use ${deprecation.replacement} instead.` : 'It has no replacement.');
}

/** Appends one text block, such as a deprecation notice, to a tool result. */
export function appendText(result: CallToolResult, text: string): CallToolResult {
  return { ...result, content: [...(result.content ?? []), { type: 'text', text }] };
}

/** Wraps a deprecated tool's handler so each result ends with one line naming the replacement. */
export function withDeprecationNotice<Args extends unknown[]>(
  name: string,
  handler: (...args: Args) => CallToolResult | Promise<CallToolResult>,
  deprecation: ToolDeprecation
): (...args: Args) => Promise<CallToolResult> {
  const notice = deprecationNotice(name, deprecation);
  return async (...args) => appendText(await handler(...args), notice);
}

/**
 * Marks a tool parameter deprecated: its description starts with
 * `DEPRECATED: use <replacement> instead.` and its JSON Schema has
 * `deprecated: true`. Apply it to the complete field, after `.optional()` and
 * `.describe()`.
 */
export function deprecateParameter<Schema extends z.ZodType>(schema: Schema, deprecation: ParameterDeprecation): Schema {
  const notice = deprecation.replacement
    ? `${DEPRECATED_PREFIX} use ${deprecation.replacement} instead.`
    : `${DEPRECATED_PREFIX} will be removed; omit it.`;
  return schema.meta({ deprecated: true, description: [notice, schema.description].filter(Boolean).join(' ') });
}

/** True for a parameter marked with {@link deprecateParameter}, as opposed to a deprecated API field. */
export function isDeprecatedParameter(schema: z.core.JSONSchema.JSONSchema | boolean): boolean {
  return typeof schema === 'object' && schema.deprecated === true &&
    typeof schema.description === 'string' && schema.description.startsWith(DEPRECATED_PREFIX);
}
