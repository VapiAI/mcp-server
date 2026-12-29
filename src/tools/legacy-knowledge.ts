import type { McpServer, ToolCallback } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult, ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import type { VapiClient } from '@vapi-ai/server-sdk';
import { z } from 'zod';
import { callVapiDocs } from './read-vapi/modes/docs.js';
import type { PublicSkills } from './read-vapi/modes/skills.js';
import { redactCredentials, redactErrorMessage } from '../utils/credential-redaction.js';
import { GetApiSchemaInputSchema } from '../schemas/index.js';
import { readOnly } from './annotations.js';
import { getApiSchema, listToolSchemas, searchApiSchemas } from './read-vapi/modes/api-schema.js';
import { createSuccessResponse, withToolErrorHandling } from './utils.js';
import { deprecateTool, withDeprecationNotice } from './versioning.js';

async function legacyResult(action: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await action();
  } catch (error) {
    const detail = error instanceof Error ? redactErrorMessage(error) : 'Unknown upstream error';
    return { isError: true, content: [{ type: 'text', text: `Knowledge request failed: ${detail}` }] };
  }
}

function legacySkillResult(data: Record<string, unknown>): CallToolResult {
  const structuredContent = redactCredentials(data);
  return { content: [{ type: 'text', text: JSON.stringify(structuredContent) }], structuredContent };
}

const knowledgeDeprecation = { since: '2026-12-09', removeAfter: '2027-04-09', replacement: 'read_vapi' };

function registerDeprecated<Input extends z.ZodRawShape>(
  server: McpServer,
  name: string,
  reason: string,
  config: { inputSchema: Input; annotations: ToolAnnotations },
  handler: ToolCallback<Input>,
) {
  const deprecation = { ...knowledgeDeprecation, reason };
  const tool = server.registerTool<z.ZodRawShape, Input>(
    name,
    deprecateTool(name, { ...config, description: '' }, deprecation),
    withDeprecationNotice(name, handler, deprecation) as ToolCallback<Input>,
  );
  return { name, tool };
}

export function registerLegacyKnowledgeTools(server: McpServer, vapiClient: VapiClient, skills: PublicSkills) {
  return [
    registerDeprecated(server, 'ask_vapi_docs', 'Use mode search_docs for Vapi documentation passages and source URLs.', {
      inputSchema: {
        question: z.string().trim().min(1).max(4000).describe('A specific question about Vapi configuration, APIs, SDKs or troubleshooting. Send no API keys or private customer data.'),
        topK: z.number().int().min(1).max(20).default(8).describe('Maximum number of relevant documentation passages.'),
      },
      annotations: readOnly('Ask Vapi Docs', true),
    }, ({ question, topK }, { signal }) => legacyResult(async () => {
      const result = await callVapiDocs({ name: 'searchDocs', arguments: { query: question, topK } }, signal);
      if (!('content' in result)) throw new Error('Unexpected response from the Vapi docs MCP.');
      return redactCredentials(result) as CallToolResult;
    })),
    registerDeprecated(server, 'search_skills', 'Use mode search_skills to find public Vapi skills.', {
      inputSchema: {
        query: z.string().trim().max(500).default('').describe('Keywords describing the Vapi task, or empty to browse all skills.'),
        limit: z.number().int().min(1).max(30).default(10),
      },
      annotations: readOnly('Search Vapi Skills', true),
    }, ({ query, limit }) => legacyResult(async () => legacySkillResult(await skills.search(query, limit)))),
    registerDeprecated(server, 'load_skill', 'Use mode load_skill to read a public skill or supporting file.', {
      inputSchema: {
        name: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(100).describe('Exact skill name from search_skills.'),
        path: z.string().min(1).max(300).default('SKILL.md').describe('File path relative to the skill directory, such as SKILL.md or references/hooks.md.'),
      },
      annotations: readOnly('Load Vapi Skill', true),
    }, ({ name, path }) => legacyResult(async () => legacySkillResult(await skills.load(name, path)))),
    registerDeprecated(server, 'get_api_schema', 'Use mode search_api_schema to find names or get_api_schema to read one schema.', {
      inputSchema: GetApiSchemaInputSchema.shape,
      annotations: readOnly('Get API Schema'),
    }, withToolErrorHandling(async ({ name, search, tool }) => {
      if (tool && !name && !search) return createSuccessResponse(listToolSchemas(tool));
      if (!name) return createSuccessResponse(await searchApiSchemas(vapiClient, search ?? '', tool));
      const data = await getApiSchema(vapiClient, name, tool);
      if ('name' in data) {
        return tool ? { content: [{ type: 'text', text: JSON.stringify(data) }] } : createSuccessResponse(data);
      }
      const suggestions = data.similar.length ? ` Similar names: ${data.similar.join(', ')}` : '';
      return { isError: true, content: [{ type: 'text', text: `No schema named ${redactCredentials(name)}.${suggestions}` }] };
    }, { tool: 'get_api_schema' })),
  ];
}
