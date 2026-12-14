import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { summarizeInputSchema } from '../tools/input-schema.js';
import { inputContract } from './assistant-openapi.js';
import { toolInputContract } from './tool-discovery.js';
import { withTargetId } from './target-id.js';
import { legacyCreateToolInput, legacyToolDescription, legacyToolFields, legacyToolShape, normalizeLegacyToolFields, usesLegacyToolShape } from './legacy-tool-input.js';

type Operation = 'create_tool' | 'update_tool';
export type ToolPayload = Record<string, unknown> & { type: string };
const snapshot = JSON.parse(readFileSync(new URL('./tool-openapi.json', import.meta.url), 'utf8'));
export const toolOperations: Record<Operation, Record<string, string>> = snapshot.operations;
export const toolSchemaSource = snapshot.source;
export const toolDefinitions = snapshot.definitions as Record<string, z.core.JSONSchema.JSONSchema>;
// Small worked requests are disclosed only with the corresponding schema.
// These are configuration examples; credentials and provider setup belong to
// the API documentation and optional create-tool skill references.
export const toolExamples: Record<string, Record<string, unknown>[]> = {
  CreateFunctionToolDTO: [{ type: 'function', function: { name: 'lookup_order', description: 'Look up an order by its ID.', parameters: { type: 'object', properties: { orderId: { type: 'string' } }, required: ['orderId'] } }, server: { url: 'https://example.com/vapi/tools' } }],
  CreateApiRequestToolDTO: [{ type: 'apiRequest', name: 'lookup_order', method: 'GET', url: 'https://example.com/orders/{{orderId}}' }],
  CreateGoogleSheetsRowAppendToolDTO: [{ type: 'google.sheets.row.append', messages: [{ type: 'request-start', content: 'I will add that to the spreadsheet.' }] }],
};
const validators = new Map<string, z.ZodType>();
function validator(name: string) {
  let schema = validators.get(name);
  if (!schema) {
    const contract = JSON.parse(JSON.stringify(inputContract({ ...toolDefinitions[name], definitions: toolDefinitions }),
      (key, value) => key === '$ref' && typeof value === 'string' ? value.replace('#/components/schemas/', '#/definitions/') : value));
    schema = z.fromJSONSchema(contract, { defaultTarget: 'openapi-3.0' });
    validators.set(name, schema);
  }
  return schema;
}
export function validateToolPayload(operation: Operation, type: unknown, input: unknown, ctx: z.RefinementCtx) {
  const name = typeof type === 'string' ? toolOperations[operation][type] : undefined;
  if (!name) {
    ctx.addIssue({ code: 'invalid_value', path: ['type'], values: Object.keys(toolOperations[operation]) });
    return;
  }
  const result = validator(name).safeParse(input);
  if (!result.success) for (const issue of result.error.issues) ctx.addIssue({ ...issue });
}
type JsonType = 'string' | 'number' | 'integer' | 'boolean' | 'object' | 'array' | 'null';
function fieldTypes(field: z.core.JSONSchema.JSONSchema | boolean | undefined, depth = 0): JsonType[] {
  if (!field || typeof field === 'boolean' || depth > 4) return [];
  if (field.type) return (Array.isArray(field.type) ? field.type : [field.type]) as JsonType[];
  const name = field.$ref?.split('/').pop();
  if (name) return fieldTypes(toolDefinitions[name], depth + 1);
  return [...(field.oneOf ?? []), ...(field.anyOf ?? []), ...(field.allOf ?? [])]
    .flatMap(branch => fieldTypes(branch, depth + 1));
}
function decodeString(value: string, types: JsonType[]): unknown {
  const text = value.trim();
  if ((types.includes('object') && text.startsWith('{')) || (types.includes('array') && text.startsWith('['))) {
    try {
      const parsed: unknown = JSON.parse(text);
      const kind = Array.isArray(parsed) ? 'array' : parsed === null ? 'null' : typeof parsed;
      return types.includes(kind as JsonType) ? parsed : value;
    } catch {
      return value;
    }
  }
  if ((types.includes('number') || types.includes('integer')) && /^-?\d+(\.\d+)?$/.test(text)) return Number(text);
  if (types.includes('boolean') && (text === 'true' || text === 'false')) return text === 'true';
  return value;
}
/**
 * Some MCP clients send object, array, number, and boolean tool fields as JSON
 * text because the advertised contract defines them inside variant branches.
 * Decode a top-level string only when every candidate DTO that defines the
 * field rejects strings, so a genuine string value is never reinterpreted.
 */
export function decodeStringifiedToolFields(operation: Operation, input: Record<string, unknown>): Record<string, unknown> {
  const typed = typeof input.type === 'string' ? toolOperations[operation][input.type] : undefined;
  const candidates = typed ? [typed] : Object.values(toolOperations[operation]);
  let output: Record<string, unknown> | undefined;
  for (const [key, value] of Object.entries(input)) {
    if (typeof value !== 'string' || key === 'type' || key === 'id') continue;
    const fields = candidates.map(name => toolDefinitions[name].properties?.[key]).filter(field => field !== undefined);
    const perDto = fields.map(field => fieldTypes(field));
    if (!perDto.length || perDto.some(types => !types.length || types.includes('string'))) continue;
    const decoded = decodeString(value, [...new Set(perDto.flat())]);
    if (decoded !== value) (output ??= { ...input })[key] = decoded;
  }
  return output ?? input;
}

// Validate the published DTO without using its parsed result: imports may strip
// extension fields. The SDK receives the original API payload, without MCP defaults.
const toolIdSchema = z.fromJSONSchema(snapshot.id, { defaultTarget: 'openapi-3.0' }) as z.ZodType<string>;
const legacyUpdateToolInput = withTargetId(legacyToolFields.extend({ type: z.string().optional() }), 'toolId', toolIdSchema);

function writeContract(operation: Operation, legacyInput: z.ZodType) {
  const current = toolInputContract(toolOperations[operation], toolDefinitions, operation === 'update_tool' ? snapshot.id : undefined);
  const { anyOf, ...legacy } = summarizeInputSchema(z.toJSONSchema(legacyInput, { io: 'input', target: 'draft-07' }));
  // Keep recursive API payloads in schema lookup, as for the direct contract.
  const fields = legacy.properties as Record<string, z.core.JSONSchema.JSONSchema>;
  fields.function.properties!.parameters = { type: 'object' };
  fields.apiRequest.properties!.body = { type: 'object' };
  const destinations = fields.transferCall.properties!.destinations as z.core.JSONSchema.JSONSchema;
  destinations.items = { type: 'object' };
  return {
    type: 'object' as const,
    oneOf: [
      { ...current, not: legacyToolShape },
      {
        ...legacy,
        allOf: [legacyToolShape, ...(anyOf ? [{ anyOf }] : [])],
        deprecated: true,
        description: legacyToolDescription,
      },
    ],
  };
}

export const toolCreateInputContract = writeContract('create_tool', legacyCreateToolInput);
export const toolUpdateInputContract = writeContract('update_tool', legacyUpdateToolInput);

const apiCreateTool = z.record(z.string(), z.unknown()).superRefine((input, ctx) => {
  validateToolPayload('create_tool', input.type, input, ctx);
}) as unknown as z.ZodType<ToolPayload, Record<string, unknown>>;
function toolShape<T>(operation: Operation, current: z.ZodType<T>, legacy: z.ZodType<T>) {
  return z.record(z.string(), z.unknown()).transform((input, ctx) => {
    const result = usesLegacyToolShape(input)
      ? legacy.safeParse(input)
      : current.safeParse(decodeStringifiedToolFields(operation, input));
    if (result.success) return result.data;
    for (const issue of result.error.issues) ctx.addIssue({ ...issue });
    return z.NEVER;
  });
}

export const ToolCreateSchema = toolShape(
  'create_tool',
  apiCreateTool,
  legacyCreateToolInput
    .transform((input): Record<string, unknown> => ({ type: input.type, ...normalizeLegacyToolFields(input) }))
    .pipe(apiCreateTool),
);

export const legacyToolReplacements = Symbol('legacyToolReplacements');
type ToolUpdatePayload = Record<string, unknown> & {
  id: string;
  [legacyToolReplacements]?: Set<string>;
};

export const ToolUpdateSchema = toolShape<ToolUpdatePayload>(
  'update_tool',
  withTargetId(z.looseObject({}), 'toolId', toolIdSchema),
  legacyUpdateToolInput.transform((input): ToolUpdatePayload => ({
    ...normalizeLegacyToolFields(input),
    ...(input.type !== undefined && { type: input.type }),
    id: input.id,
    ...(input.additionalFields && { [legacyToolReplacements]: new Set(Object.keys(input.additionalFields)) }),
  })),
);
export function validateToolUpdate(type: string, input: Record<string, unknown>): Record<string, unknown> {
  return z.record(z.string(), z.unknown()).superRefine((value, ctx) => {
    if (value.type !== undefined && value.type !== type) ctx.addIssue({ code: 'custom', path: ['type'], message: 'Tool type must match the existing tool.' });
    validateToolPayload('update_tool', type, value, ctx);
  }).parse(input);
}
