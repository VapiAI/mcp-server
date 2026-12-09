import { VapiClient, VapiEnvironment, VapiError } from '@vapi-ai/server-sdk';

import { toolDefinitions, toolExamples, toolOperations, toolSchemaSource } from '../schemas/tool-openapi.js';
import { redactCredentials, redactSchemaExamples } from '../utils/credential-redaction.js';

type ToolOperation = keyof typeof toolOperations;
type SchemaMap = Record<string, unknown>;

// The OpenAPI spec is about 2 MB, so load it once per client and keep only
// its schemas. It is fetched through the client so it comes from the same
// API environment the other tools call.
const schemaCache = new WeakMap<VapiClient, Promise<SchemaMap>>();

type Supplier = string | (() => string | Promise<string>) | undefined;

// vapiClient.fetch resolves relative paths only against an explicitly
// configured base URL, so resolve it the way the SDK's own resource clients
// do: baseUrl, then environment, then the default API host.
export async function resolveBaseUrl(vapiClient: VapiClient): Promise<string> {
  const options = (
    vapiClient as unknown as {
      _options?: { baseUrl?: Supplier; environment?: Supplier };
    }
  )._options;
  const get = async (supplier: Supplier) =>
    typeof supplier === 'function' ? await supplier() : supplier;
  return (
    (await get(options?.baseUrl)) ??
    (await get(options?.environment)) ??
    VapiEnvironment.Default
  );
}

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
  return {
    source: toolSchemaSource,
    tool,
    types: Object.entries(toolOperations[tool]).map(([type, schema]) => ({ type, schema })),
    guidance: 'Look up a schema name using read_vapi with mode get_api_schema and the same tool argument, then follow referencedSchemas. Published examples appear in schema properties. For worked examples, load the create-tool skill.',
  };
}

export async function searchApiSchemas(vapiClient: VapiClient, search: string, tool?: ToolOperation) {
  const schemas = tool ? toolDefinitions : await loadSchemas(vapiClient);
  const matches = findSchemaNames(schemas, search);
  return { matches: matches.slice(0, MAX_MATCHES), total: matches.length };
}

export async function getApiSchema(vapiClient: VapiClient, name: string, tool?: ToolOperation) {
  const schemas = tool ? toolDefinitions : await loadSchemas(vapiClient);
  const schema = Object.hasOwn(schemas, name) ? schemas[name] : undefined;
  if (!schema) return { similar: findSchemaNames(schemas, name).slice(0, 10) };

  const references = JSON.stringify(schema).matchAll(/#\/components\/schemas\/([\w.-]+)/g);
  const referencedSchemas = [...new Set(Array.from(references, match => match[1]))];
  const result = { name, schema, referencedSchemas };
  return tool ? {
    ...result,
    schema: redactSchemaExamples(schema),
    source: toolSchemaSource,
    examples: redactCredentials(toolExamples[name] ?? []),
  } : result;
}
