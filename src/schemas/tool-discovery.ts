import type { z } from 'zod';
import { DEPRECATED_PREFIX } from '../tools/versioning.js';
import { targetIdRequirement } from './target-id.js';

type JsonSchema = z.core.JSONSchema.JSONSchema;

function refType(schema: JsonSchema | boolean, definitions: Record<string, JsonSchema>): JsonSchema['type'] {
  if (typeof schema === 'boolean') return undefined;
  return schema.type ?? definitions[schema.$ref?.split('/').pop() ?? '']?.type;
}

// A union such as a literal string or a JSON object keeps every branch type.
function unionType(field: JsonSchema, definitions: Record<string, JsonSchema>): JsonSchema['type'] {
  const branchTypes = (field.oneOf ?? field.anyOf)?.map(branch => refType(branch, definitions));
  if (!branchTypes?.length || !branchTypes.every(Boolean)) return undefined;
  const types = [...new Set(branchTypes.flat())] as Exclude<JsonSchema['type'], undefined>[];
  return types.length > 1 ? types as JsonSchema['type'] : types[0];
}

// Summarize one field without traversing its dependencies. The write handler
// validates the complete DTO, including nested objects and sparse updates.
function fieldSummary(field: JsonSchema | boolean, definitions: Record<string, JsonSchema>): JsonSchema | boolean {
  if (typeof field === 'boolean') return field;
  const ref = field.$ref ?? field.allOf?.[0]?.$ref;
  const name = ref?.split('/').pop();
  const type = field.type ?? (name && definitions[name]?.type) ?? unionType(field, definitions);
  const summary: JsonSchema = {};
  if (type) summary.type = type;
  if (field.enum) summary.enum = field.enum;
  if (field.format) summary.format = field.format;
  if (field.minimum !== undefined) summary.minimum = field.minimum;
  if (field.maximum !== undefined) summary.maximum = field.maximum;
  // Clients such as Codex treat an array without items as an array of strings.
  if (type === 'array') {
    const items = typeof field.items === 'object' && !Array.isArray(field.items) ? field.items : undefined;
    const itemType = items && (items.type ?? refType(items, definitions) ?? unionType(items, definitions));
    summary.items = itemType ? { type: itemType } : {};
  }
  if (name) summary.description = `Schema: ${name}.`;
  return field.nullable ? { anyOf: [summary, { type: 'null' }] } : summary;
}

export function toolInputContract(
  variants: Record<string, string>,
  definitions: Record<string, JsonSchema>,
  id?: JsonSchema
): JsonSchema {
  const operation = id ? 'update_tool' : 'create_tool';
  const branches = Object.entries(variants).map(([type, name]) => {
    const { properties, required } = definitions[name];
    const fields = Object.fromEntries(Object.entries(properties ?? {}).map(([key, field]) =>
      [key, fieldSummary(field, definitions)]
    ));
    if (type === 'handoff') {
      fields.destinations = {
        type: 'array',
        items: { type: 'object' },
        description: 'For an assistant destination, use assistantId for a saved assistant or assistantName for a squad member. ' +
          `For a dynamic handoff, put the inline object in assistant. Look up read_vapi({"mode":"get_api_schema","tool":"${operation}","name":"TransientAssistantDTO"}). ` +
          'For a squad, use squadId or supply squad using CreateSquadDTO.',
      };
    }
    return { title: name, properties: fields, ...(required?.length ? { required } : {}) };
  });
  return {
    type: 'object',
    properties: {
      ...(id ? { id, toolId: { ...id, deprecated: true, description: `${DEPRECATED_PREFIX} use id instead.` } } : {}),
      type: {
        type: 'string',
        enum: Object.keys(variants),
        description: `Look up a variant or nested field with read_vapi({"mode":"get_api_schema","tool":"${operation}","name":"<schema name>"}). Each variant's title is its schema name.`,
      },
    },
    ...(id
      ? { allOf: [targetIdRequirement('toolId')] }
      : { required: ['type'] }),
    // With no type on an update, several branches can match. The handler
    // reads the saved type before validating the edit.
    [id ? 'anyOf' : 'oneOf']: branches,
  };
}
