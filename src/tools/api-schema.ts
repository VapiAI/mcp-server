import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { VapiClient, VapiEnvironment, VapiError } from '@vapi-ai/server-sdk';

import { GetApiSchemaInputSchema } from '../schemas/index.js';
import { createSuccessResponse, withToolErrorHandling } from './utils.js';
import { readOnly } from './annotations.js';

type SchemaMap = Record<string, unknown>;

// The OpenAPI spec is about 2 MB, so load it once per client and keep only
// its schemas. It is fetched through the client so it comes from the same
// API environment the other tools call.
const schemaCache = new WeakMap<VapiClient, Promise<SchemaMap>>();

type Supplier = string | (() => string | Promise<string>) | undefined;

// vapiClient.fetch resolves relative paths only against an explicitly
// configured base URL, so resolve it the way the SDK's own resource clients
// do: baseUrl, then environment, then the default API host.
async function resolveBaseUrl(vapiClient: VapiClient): Promise<string> {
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

export async function searchApiSchemas(vapiClient: VapiClient, search: string) {
  const matches = findSchemaNames(await loadSchemas(vapiClient), search);
  return { matches: matches.slice(0, MAX_MATCHES), total: matches.length };
}

export async function getApiSchema(vapiClient: VapiClient, name: string) {
  const schemas = await loadSchemas(vapiClient);
  const schema = Object.hasOwn(schemas, name) ? schemas[name] : undefined;
  if (!schema) return { similar: findSchemaNames(schemas, name).slice(0, 10) };

  const references = JSON.stringify(schema).matchAll(/#\/components\/schemas\/([\w.-]+)/g);
  const referencedSchemas = [...new Set(Array.from(references, match => match[1]))];
  return { name, schema, referencedSchemas };
}

export const registerApiSchemaTools = (
  server: McpServer,
  vapiClient: VapiClient
) => {
  server.registerTool(
    'get_api_schema',
    {
      description:
        'Compatibility entry point for OpenAPI components. For new lookups, use read_vapi with mode search_api_schema or get_api_schema. ' +
        'Here, pass search to find names or name to get a schema and its referencedSchemas.',
      inputSchema: GetApiSchemaInputSchema.shape,
      annotations: readOnly('Get API Schema'),
    },
    withToolErrorHandling(async (data) => {
      if (!data.name) return createSuccessResponse(await searchApiSchemas(vapiClient, data.search ?? ''));
      const result = await getApiSchema(vapiClient, data.name);
      if (!result.similar) return createSuccessResponse(result);

      return {
        isError: true,
        content: [{ type: 'text', text: `No schema named ${data.name}.` +
          (result.similar.length > 0 ? ` Similar names: ${result.similar.join(', ')}` : '') }],
      };
    }, { tool: 'get_api_schema' })
  );
};
