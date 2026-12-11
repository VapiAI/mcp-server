import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RequestHandlerExtra } from '@modelcontextprotocol/sdk/shared/protocol.js';
import type { CallToolResult, ServerNotification, ServerRequest, ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { withToolErrorHandling, type ToolRecovery } from './utils.js';
import { summarizeInputSchema } from './input-schema.js';
import { appendText, deprecateTool, DEPRECATED_PREFIX, isDeprecatedParameter, withDeprecationNotice, type ToolDeprecation } from './versioning.js';
import type { RemovedParameter } from './removed-tools.js';

type Issue = z.core.$ZodIssue;
type FieldIssue = {
  path: string; code: string; message: string; allowedValues?: unknown[]; replacement?: string;
  allowedValuesTruncated?: boolean;
  expected?: string; minimum?: number; maximum?: number; format?: string;
};
const MAX_ISSUES = 12;
const MAX_OPTIONS = 8;
const at = (input: unknown, path: PropertyKey[]) => path.reduce<unknown>((value, key) =>
  value !== null && typeof value === 'object' ? (value as Record<PropertyKey, unknown>)[key] : undefined, input);
const fieldPath = (path: PropertyKey[]) => path.map((key, index) =>
  typeof key === 'number' ? `[${key}]` : `${index ? '.' : ''}${String(key)}`).join('') || '$';
const matchesShape = (issues: Issue[], kind: string): boolean => !issues.some(issue => issue.path.length === 0 && (
  issue.code === 'invalid_type' && issue.expected !== kind ||
  issue.code === 'invalid_union' && issue.errors.every(branch => !matchesShape(branch, kind))
));

// Select the supplied provider's branch before formatting a union failure.
// Otherwise a single forbidden field can emit dozens of unrelated providers.
export function validationIssues(issues: Issue[], input: unknown, prefix: PropertyKey[] = []): FieldIssue[] {
  return issues.flatMap((issue): FieldIssue[] => {
    const path = [...prefix, ...issue.path];
    if (issue.code === 'invalid_union') {
      const value = at(input, path);
      const kind = Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value;
      const compatible = issue.errors.filter(branch => matchesShape(branch, kind));
      if (compatible.length === 1) return validationIssues(compatible[0], input, path);
      let record = value && typeof value === 'object' ? value as Record<string, unknown> : {};
      // LLM configuration also accepts a JSON string. Decode only to select
      // the correct branch; submitted values never enter the error response.
      if (typeof value === 'string') {
        try {
          const decoded = JSON.parse(value);
          if (decoded && typeof decoded === 'object') record = decoded;
        } catch { /* The JSON parser's existing issue supplies the correction. */ }
      }
      const missingDiscriminator = compatible.length ? ['provider', 'type'].find(key => compatible.every(branch =>
        branch.some(child => child.path.length === 1 && child.path[0] === key && child.code === 'invalid_value'))) : undefined;
      const discriminator = missingDiscriminator ?? (typeof record.provider === 'string' ? 'provider' : typeof record.type === 'string' ? 'type' : undefined);
      if (discriminator) {
        const matches = compatible.filter(branch => !branch.some(child => child.path.length === 1 && child.path[0] === discriminator && child.code === 'invalid_value'));
        if (matches.length === 1) return validationIssues(matches[0], input, path);
        if (matches.length === 0) {
          const options = compatible.flatMap(branch => branch.flatMap(child => child.code === 'invalid_value' && child.path[0] === discriminator ? child.values : []));
          return [optionIssue([...path, discriminator], options)];
        }
      }
      if (compatible.length && compatible.every(branch => branch.every(child => child.path.length === 0 && child.code === 'invalid_value'))) {
        return [optionIssue(path, compatible.flatMap(branch => branch.flatMap(child => child.code === 'invalid_value' ? child.values : [])))];
      }
      const expected = [...new Set(issue.errors.flatMap(branch => branch.flatMap(child => child.code === 'invalid_type' && child.path.length === 0 ? [child.expected] : [])))];
      return [{ path: fieldPath(path), code: 'invalid_union', message: expected.length ? `Expected ${expected.join(' or ')}.` : 'Does not match the supported configuration; check the API schema for this field.' }];
    }
    if (issue.code === 'unrecognized_keys') return issue.keys.map(key => ({
      path: fieldPath([...path, key]), code: 'unrecognized_key',
      message: 'This field is not supported for the selected provider or configuration; remove it.',
    }));
    if (issue.code === 'invalid_value') return [optionIssue(path, issue.values)];
    const detail: FieldIssue = { path: fieldPath(path), code: issue.code, message: issue.message.slice(0, 300) };
    if (issue.code === 'invalid_type') detail.expected = issue.expected;
    if (issue.code === 'too_big' && typeof issue.maximum === 'number') detail.maximum = issue.maximum;
    if (issue.code === 'too_small' && typeof issue.minimum === 'number') detail.minimum = issue.minimum;
    if (issue.code === 'invalid_format') detail.format = issue.format;
    return [detail];
  });
}

function optionIssue(path: PropertyKey[], values: unknown[]): FieldIssue {
  const unique = [...new Set(values)];
  const allowedValues = unique.slice(0, MAX_OPTIONS);
  return {
    path: fieldPath(path), code: 'invalid_value', allowedValues, allowedValuesTruncated: unique.length > MAX_OPTIONS,
    message: `Expected one of: ${allowedValues.map(value => JSON.stringify(value)).join(', ')}${unique.length > MAX_OPTIONS ? ` (and ${unique.length - MAX_OPTIONS} more; see the API schema for this field)` : ''}.`,
  };
}

export function validationErrorResponse(name: string, error: z.ZodError, input: unknown): CallToolResult {
  return validationIssuesResponse(name, validationIssues(error.issues, input));
}

function validationIssuesResponse(name: string, all: FieldIssue[]): CallToolResult {
  const issues = all.slice(0, MAX_ISSUES);
  return {
    isError: true,
    content: [{ type: 'text' as const, text: `Input validation error for ${name}:\n${issues.map(issue => `- ${issue.path}: ${issue.message}`).join('\n')}${all.length > MAX_ISSUES ? `\n${all.length - MAX_ISSUES} additional issues omitted.` : ''}\nCorrect the listed fields and retry.` }],
    structuredContent: { validationError: { code: 'INVALID_ARGUMENTS', tool: name, issues, truncated: all.length > MAX_ISSUES } },
  };
}

// Arguments a host adds to every tool. The hosted server's PostHog integration
// advertised `context` (until AX-32) and `llm_model` on every tool, and clients
// with those definitions still send them. Every tool accepts and drops them
// before validation, so they never reach a handler or the Vapi API.
export const HOST_ARGUMENTS: readonly string[] = ['context', 'llm_model'];

export type ToolExtra = RequestHandlerExtra<ServerRequest, ServerNotification>;

function removedParameterIssue(key: string, { removedOn, replacement, migration }: RemovedParameter): FieldIssue {
  return {
    path: key, code: 'removed_parameter',
    message: `Removed on ${removedOn}. ${replacement ? `Use ${replacement} instead.` : 'Omit it.'}${migration ? ` ${migration}` : ''}`,
    ...(replacement ? { replacement } : {}),
  };
}

// Unknown-parameter policy: MCP never silently drops an argument. Tool input
// objects are strict, so an unknown top-level argument fails validation and
// is named in the error. Tools whose top level is an open Vapi API payload
// (create_tool, update_tool) forward unknown fields to the API's own
// validation instead. Removed parameters fail with their replacement.
export function registerValidatedTool<Schema extends z.ZodType>(
  server: McpServer,
  name: string,
  config: {
    description: string;
    inputSchema: Schema;
    annotations: ToolAnnotations;
    advertisedInputSchema?: z.core.JSONSchema.JSONSchema;
    _meta?: Record<string, unknown>;
    // Per-status recovery text; a function when it depends on the arguments.
    recovery?: ToolRecovery | ((params: z.output<Schema>) => ToolRecovery);
    // Marks the tool deprecated in tools/list and on every result. To rename a
    // tool, register the new name, then register the old name with the same
    // schema and handler and `deprecated: { replacement: '<new name>', ... }`.
    deprecated?: ToolDeprecation;
    // Parameters removed after their deprecation window. A call that still
    // passes one fails and names its replacement instead of ignoring it.
    removedParameters?: Readonly<Record<string, RemovedParameter>>;
  },
  handler: (params: z.output<Schema>, extra: ToolExtra) => Promise<CallToolResult>
) {
  const { inputSchema: schema, advertisedInputSchema, recovery, deprecated, removedParameters = {}, ...baseConfig } = config;
  const toolConfig = deprecated ? deprecateTool(name, baseConfig, deprecated) : baseConfig;
  const context = { tool: name, write: toolConfig.annotations.readOnlyHint === false };
  const execute = (params: z.output<Schema>, extra: ToolExtra) => withToolErrorHandling(handler, {
    ...context,
    ...(recovery ? { recovery: typeof recovery === 'function' ? recovery(params) : recovery } : {}),
  })(params, extra);
  const inputContract = z.toJSONSchema(schema, { io: 'input', target: 'draft-07' });
  const parameters = Object.entries(inputContract.properties ?? {});
  const removed = Object.keys(removedParameters);
  const stillDeclared = removed.filter(key => parameters.some(([parameter]) => parameter === key));
  if (stillDeclared.length) throw new Error(`${name}: removed parameters are still in the input schema: ${stillDeclared.join(', ')}.`);
  // Open API payloads (create_tool) report unknown keys from the API contract instead.
  const closed = inputContract.additionalProperties === false;
  const accepted = parameters.filter(([, field]) => typeof field === 'boolean' || field.deprecated !== true || isDeprecatedParameter(field))
    .map(([parameter]) => parameter);
  // "DEPRECATED: use x instead." becomes "parameter y is deprecated: use x instead."
  const deprecatedParameters = parameters.flatMap(([parameter, field]) => isDeprecatedParameter(field)
    ? [[parameter, `Warning: parameter ${parameter} is deprecated: ${(field as { description: string }).description
      .slice(DEPRECATED_PREFIX.length).trim().match(/^.*?\.(?=\s|$)/)?.[0]}`] as const]
    : []);
  // Advertise the supplied contract or a compact summary and parse inputs once. This
  // boundary lets us format validation failures before the SDK stringifies a
  // raw ZodError. No request reaches the API handler before parsing succeeds.
  const transportSchema = z.object({}).passthrough().meta(advertisedInputSchema ?? summarizeInputSchema(inputContract));
  const callback = async (raw: Record<string, unknown>, extra: ToolExtra) => {
    const args = { ...raw };
    for (const key of HOST_ARGUMENTS) delete args[key];
    const removedIssues = removed.filter(key => key in args).map(key => {
      delete args[key];
      return removedParameterIssue(key, removedParameters[key]);
    });
    const parsed = await schema.safeParseAsync(args);
    if (removedIssues.length || !parsed.success) {
      const issues = parsed.success ? [] : validationIssues(parsed.error.issues, args).map(issue =>
        closed && issue.code === 'unrecognized_key' && issue.path in args
          ? { ...issue, message: `${name} has no such parameter; remove it. Accepted parameters: ${accepted.join(', ') || 'none'}.` }
          : issue);
      return validationIssuesResponse(name, [...removedIssues, ...issues]);
    }
    const result = await execute(parsed.data, extra);
    return deprecatedParameters.filter(([parameter]) => parameter in args)
      .reduce((current, [, warning]) => appendText(current, warning), result);
  };
  return server.registerTool(name, { ...toolConfig, inputSchema: transportSchema },
    deprecated ? withDeprecationNotice(name, callback, deprecated) : callback);
}
