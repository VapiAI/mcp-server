import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { summarizeInputSchema, typeSummary } from '../tools/input-schema.js';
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
// Validate the published DTO without using its parsed result: imports may strip
// extension fields. The SDK receives the original API payload, without MCP defaults.
const toolIdSchema = z.fromJSONSchema(snapshot.id, { defaultTarget: 'openapi-3.0' }) as z.ZodType<string>;
const legacyUpdateToolInput = withTargetId(legacyToolFields.extend({ type: z.string().optional() }), 'toolId', toolIdSchema);

type JsonSchema = z.core.JSONSchema.JSONSchema;

// Some clients, including Claude clients, do not read fields that are defined
// only inside oneOf/anyOf branches and send their values as JSON text. Declare
// each field once at the top level with the union of its branch types; the
// branches still describe which fields belong to each variant.
function topLevelFields(current: JsonSchema, legacy: JsonSchema): Record<string, JsonSchema> {
  const fields = { ...current.properties } as Record<string, JsonSchema>;
  const definitions = new Map<string, JsonSchema[]>();
  const add = (properties: JsonSchema['properties']) => {
    for (const [key, field] of Object.entries(properties ?? {})) {
      if (typeof field !== 'boolean') definitions.set(key, [...definitions.get(key) ?? [], field]);
    }
  };
  for (const branch of current.oneOf ?? current.anyOf ?? []) add(branch.properties);
  const legacyOnly = Object.keys(legacy.properties ?? {}).filter(key => !definitions.has(key));
  add(legacy.properties);
  for (const [key, schemas] of definitions) {
    if (Object.hasOwn(fields, key)) continue;
    const descriptions = new Set(schemas.map(schema => schema.description));
    const description = descriptions.size === 1 ? schemas[0].description : undefined;
    fields[key] = legacyOnly.includes(key)
      ? { ...typeSummary(schemas), deprecated: true, description: legacyToolDescription }
      : { ...typeSummary(schemas), ...(description && { description }) };
  }
  return fields;
}

// A branch entry that matches its top-level declaration only marks the field as
// part of that variant. Keep entries that add an enum, format or narrower type.
function withoutRepeatedFields(current: JsonSchema, fields: Record<string, JsonSchema>): JsonSchema {
  const repeats = (name: string, field: JsonSchema | boolean) => {
    if (typeof field === 'boolean') return false;
    // An empty items schema adds no constraint to an array declaration.
    const { items, ...rest } = field;
    const declared = items && Object.keys(items).length ? field : rest;
    return isDeepStrictEqual(declared, fields[name]);
  };
  const strip = (properties: JsonSchema['properties']) => Object.fromEntries(Object.entries(properties ?? {})
    .map(([name, field]) => [name, repeats(name, field) ? {} : field]));
  const key = current.oneOf ? 'oneOf' : 'anyOf';
  return {
    ...current,
    properties: strip(current.properties),
    [key]: (current[key] ?? []).map(branch => ({ ...branch, properties: strip(branch.properties) })),
  };
}

function writeContract(operation: Operation, legacyInput: z.ZodType) {
  const current = toolInputContract(toolOperations[operation], toolDefinitions, operation === 'update_tool' ? snapshot.id : undefined);
  const { anyOf, ...legacy } = summarizeInputSchema(z.toJSONSchema(legacyInput, { io: 'input', target: 'draft-07' }));
  // Keep recursive API payloads in schema lookup, as for the direct contract.
  const fields = legacy.properties as Record<string, z.core.JSONSchema.JSONSchema>;
  fields.function.properties!.parameters = { type: 'object' };
  fields.apiRequest.properties!.body = { type: 'object' };
  const destinations = fields.transferCall.properties!.destinations as z.core.JSONSchema.JSONSchema;
  destinations.items = { type: 'object' };
  const properties = topLevelFields(current, legacy);
  return {
    type: 'object' as const,
    properties,
    ...(current.required && { required: current.required }),
    oneOf: [
      { ...withoutRepeatedFields(current, properties), not: legacyToolShape },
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
function toolShape<T>(current: z.ZodType<T>, legacy: z.ZodType<T>) {
  return z.record(z.string(), z.unknown()).transform((input, ctx) => {
    const result = (usesLegacyToolShape(input) ? legacy : current).safeParse(input);
    if (result.success) return result.data;
    for (const issue of result.error.issues) ctx.addIssue({ ...issue });
    return z.NEVER;
  });
}

export const ToolCreateSchema = toolShape(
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
