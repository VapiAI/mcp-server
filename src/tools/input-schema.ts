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
    if (key === 'description' && typeof value === 'string' && value.length > 180) continue;
    if (key === 'enum' && Array.isArray(value) && value.length > 8) continue;
    if (key === 'properties') {
      // Hide internal retired fields; keep public migration aliases discoverable.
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
// share. Each provider's other settings stay in its API schema, which the
// description names, so the catalog does not grow with every provider field.
function providerSummary(schema: JsonSchema, alternatives: JsonSchema[], tool?: string): JsonSchema {
  const fields = (key: string) => alternatives.flatMap(branch => branch.properties?.[key] ? [branch.properties[key]] : []);
  const keys = [...new Set(alternatives.flatMap(branch => Object.keys(branch.properties!)))];
  const shared = keys.filter(key => key !== 'provider' && fields(key).length * 2 >= alternatives.length)
    .map(key => [key, typeSummary(fields(key))] as const)
    .filter(([, summary]) => ['string', 'number', 'integer', 'boolean'].includes(String(summary.type)));
  const schemas = alternatives.flatMap(branch => {
    const field = branch.properties!.provider as JsonSchema;
    const provider = field.const ?? field.enum?.[0];
    return typeof provider === 'string' ? [[provider, branch.title] as const] : [];
  });
  const lookup = schemas.every(([, title]) => title)
    ? ` ${keys.length > shared.length + 1 ? 'Valid models and other settings' : 'Valid models'} depend on the provider. Look up its schema with read_vapi({"mode":"get_api_schema",${tool ? `"tool":"${tool}",` : ''}"name":"<schema>"}): ${schemas.map(([provider, title]) => `${provider} ${title}`).join(', ')}.`
    : '';
  return {
    type: 'object',
    properties: {
      provider: { type: 'string', enum: schemas.map(([provider]) => provider) },
      ...Object.fromEntries(shared),
    },
    required: (alternatives[0].required ?? []).filter(key => alternatives.every(branch => branch.required?.includes(key))),
    additionalProperties: keys.length > shared.length + 1,
    ...(schema.description || lookup ? { description: `${schema.description ? `${schema.description.replace(/\.?$/, '.')}` : ''}${lookup}`.trim() } : {}),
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
