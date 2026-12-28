import type { z } from 'zod';
import { isDeprecatedParameter } from './versioning.js';

type JsonSchema = z.core.JSONSchema.JSONSchema;
type SchemaType = Exclude<NonNullable<JsonSchema['type']>, unknown[]>;

// tools/list describes how to call a tool. Provider catalogs and recursive API
// definitions belong in on-demand schema lookup, not every agent's tool context.
// This projection is intentionally broader than the unchanged runtime validator.
export function summarizeInputSchema(schema: JsonSchema, tool?: string): JsonSchema {
  const alternatives = schema.oneOf ?? schema.anyOf;
  if (alternatives?.length && alternatives.every(branch => branch.type === 'object' && branch.properties?.provider)) {
    return providerSummary(schema, alternatives, tool);
  }

  // Do not expand recursive JSON Schema definitions in the advertised contract.
  // An empty schema accepts the value; the runtime validator still checks it.
  if (schema.$ref) return {};

  const summary: JsonSchema = {};
  for (const [key, value] of Object.entries(schema)) {
    // Dropping a negative constraint broadens discovery; simplifying its
    // contents could instead reject values accepted by the runtime schema.
    if (['definitions', '$defs', '$schema', 'title', 'example', 'examples', 'not'].includes(key)) continue;
    // A deprecated parameter's description carries its replacement, so keep it whole.
    if (key === 'description' && typeof value === 'string' && value.length > 180 && !isDeprecatedParameter(schema)) continue;
    if (key === 'enum' && Array.isArray(value) && value.length > 8) continue;
    if (key === 'properties') {
      // Hide retired fields while preserving public migration aliases and their deprecation metadata.
      summary.properties = Object.fromEntries(Object.entries(value as Record<string, JsonSchema>)
        .filter(([, field]) => typeof field === 'boolean' || field.deprecated !== true || isDeprecatedParameter(field))
        .map(([name, field]) => [name, typeof field === 'boolean' ? field : summarizeInputSchema(field, tool)]));
    } else if (['oneOf', 'anyOf', 'allOf'].includes(key)) {
      // Relaxed branches can overlap, so discovery must not require exclusivity.
      summary[key === 'oneOf' ? 'anyOf' : key] = (value as JsonSchema[]).map(branch => summarizeInputSchema(branch, tool));
    } else if (['items', 'additionalProperties', 'then', 'else'].includes(key) && typeof value === 'object' && value !== null) {
      summary[key] = summarizeInputSchema(value as JsonSchema, tool);
    } else {
      summary[key] = value;
    }
  }
  return summary;
}

// A provider union lists its providers and the simple settings most of them
// share. Keep the provider-to-schema mapping in read_vapi.
function providerSummary(schema: JsonSchema, alternatives: JsonSchema[], tool?: string): JsonSchema {
  const fields = (key: string) => alternatives.flatMap(branch => branch.properties?.[key] ? [branch.properties[key]] : []);
  const keys = [...new Set(alternatives.flatMap(branch => Object.keys(branch.properties!)))];
  const shared = keys.filter(key => key !== 'provider' && fields(key).length * 2 >= alternatives.length)
    .map(key => [key, typeSummary(fields(key))] as const)
    .filter(([, summary]) => ['string', 'number', 'integer', 'boolean'].includes(String(summary.type)));
  const providers = fields('provider').flatMap(field => {
    if (typeof field === 'boolean') return [];
    return typeof field.const === 'string' ? [field.const] : field.enum ?? [];
  });
  const lookup = tool ? `Provider schemas: read_vapi({"mode":"search_api_schema","tool":"${tool}"}).` : '';
  return {
    type: 'object',
    properties: {
      provider: { type: 'string', enum: providers },
      ...Object.fromEntries(shared),
    },
    required: (alternatives[0].required ?? []).filter(key => alternatives.every(branch => branch.required?.includes(key))),
    additionalProperties: keys.length > shared.length + 1,
    ...(schema.description || lookup ? { description: `${schema.description ? `${schema.description.replace(/\.?$/, '.')}` : ''} ${lookup}`.trim() } : {}),
  };
}

export function typeSummary(schemas: (JsonSchema | boolean)[]): JsonSchema {
  if (schemas.some(schema => typeof schema === 'boolean' || !schemaTypes(schema).length)) return {};
  const types = [...new Set(schemas.flatMap(schemaTypes))];
  return types.length === 1 ? { type: types[0] } : types.length ? { type: types } : {};
}

function schemaTypes(schema: JsonSchema | boolean): SchemaType[] {
  if (typeof schema === 'boolean') return [];
  if (schema.type) return Array.isArray(schema.type) ? schema.type : [schema.type];
  return (schema.oneOf ?? schema.anyOf ?? []).flatMap(schemaTypes);
}
