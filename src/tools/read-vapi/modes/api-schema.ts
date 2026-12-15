import { VapiClient, VapiError } from '@vapi-ai/server-sdk';
import { resolveBaseUrl } from '../../../client.js';
import { toolDefinitions, toolExamples, toolOperations, toolSchemaSource } from '../../../schemas/tool-openapi.js';
import { assistantDefinitions, assistantProviders, assistantSchemaSource } from '../../../schemas/assistant-openapi.js';
import { redactCredentials, redactSchemaExamples } from '../../../utils/credential-redaction.js';

type ToolOperation = keyof typeof toolOperations | 'create_assistant' | 'update_assistant';
const isAssistant = (tool?: ToolOperation) => tool === 'create_assistant' || tool === 'update_assistant';
const bundled = (tool: ToolOperation): SchemaMap => isAssistant(tool) ? assistantDefinitions : toolDefinitions;
type SchemaMap = Record<string, unknown>;

// The OpenAPI spec is about 2 MB, so load it once per client and keep only
// its schemas. It is fetched through the client so it comes from the same
// API environment the other tools call.
const schemaCache = new WeakMap<VapiClient, Promise<SchemaMap>>();

function loadSchemas(vapiClient: VapiClient): Promise<SchemaMap> {
  let schemas = schemaCache.get(vapiClient);
  if (!schemas) {
    schemas = resolveBaseUrl(vapiClient)
      .then((baseUrl) =>
        vapiClient.fetch(`${baseUrl.replace(/\/+$/, '')}/api-json`)
      )
      .then(async (response) => {
      if (!response.ok) {
        // vapiClient.fetch returns non-2xx responses instead of throwing an
        // SDK error. Attach the status and headers the shared error boundary
        // reads (status, request ID, retry delay), but never the body.
        throw new VapiError({
          message: `Could not load the Vapi API schema: HTTP ${response.status}`,
          statusCode: response.status,
          rawResponse: {
            headers: response.headers,
            redirected: response.redirected,
            status: response.status,
            statusText: response.statusText,
            type: response.type,
            url: response.url,
          },
        });
      }
      const spec = (await response.json()) as {
        components?: { schemas?: SchemaMap };
      };
      return spec.components?.schemas ?? {};
    });
    // Let the next call retry after a failed load.
    schemas.catch(() => schemaCache.delete(vapiClient));
    schemaCache.set(vapiClient, schemas);
  }
  return schemas;
}

function findSchemaNames(schemas: SchemaMap, text: string): string[] {
  const needle = text.toLowerCase();
  return Object.keys(schemas)
    .filter((name) => name.toLowerCase().includes(needle))
    .sort();
}

const MAX_MATCHES = 50;

export function listToolSchemas(tool: ToolOperation) {
  if (isAssistant(tool)) return {
    source: assistantSchemaSource,
    tool,
    ...assistantProviders,
    guidance: 'Look up a provider schema using read_vapi with mode get_api_schema and the same tool argument, then follow referencedSchemas. llm, voice and transcriber each take the fields of their provider schema.',
  };
  return {
    source: toolSchemaSource,
    tool,
    types: Object.entries(toolOperations[tool as keyof typeof toolOperations]).map(([type, schema]) => ({ type, schema })),
    guidance: 'Look up a schema name using read_vapi with mode get_api_schema and the same tool argument, then follow referencedSchemas. Published examples appear in schema properties. For worked examples, load the create-tool skill.',
  };
}

export async function searchApiSchemas(vapiClient: VapiClient, search: string, tool?: ToolOperation) {
  const schemas = tool ? bundled(tool) : await loadSchemas(vapiClient);
  const matches = findSchemaNames(schemas, search);
  return { matches: matches.slice(0, MAX_MATCHES), total: matches.length };
}

export async function getApiSchema(vapiClient: VapiClient, name: string, tool?: ToolOperation) {
  const schemas = tool ? bundled(tool) : await loadSchemas(vapiClient);
  const schema = Object.hasOwn(schemas, name) ? schemas[name] : undefined;
  if (!schema) return { similar: findSchemaNames(schemas, name).slice(0, 10) };

  const references = JSON.stringify(schema).matchAll(/#\/components\/schemas\/([\w.-]+)/g);
  const referencedSchemas = [...new Set(Array.from(references, match => match[1]))];
  const result = { name, schema, referencedSchemas };
  return tool ? {
    ...result,
    schema: redactSchemaExamples(schema),
    source: isAssistant(tool) ? assistantSchemaSource : toolSchemaSource,
    examples: redactCredentials(toolExamples[name] ?? []),
  } : result;
}
