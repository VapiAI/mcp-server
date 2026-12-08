import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { VapiClient } from '@vapi-ai/server-sdk';
import { z } from 'zod';
import { callVapiDocs } from './read-vapi/modes/docs.js';
import type { PublicSkills } from './read-vapi/modes/skills.js';
import { redactCredentials, redactErrorMessage } from '../utils/credential-redaction.js';
import { readOnly } from './annotations.js';
import { getApiSchema, searchApiSchemas } from './read-vapi/modes/api-schema.js';
import { createSuccessResponse, withToolErrorHandling } from './utils.js';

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

export function registerLegacyKnowledgeTools(server: McpServer, vapiClient: VapiClient, skills: PublicSkills) {
  return [
    server.registerTool('ask_vapi_docs', {
      description: 'Deprecated. Use read_vapi with mode search_docs for Vapi documentation passages and source URLs.',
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
    server.registerTool('search_skills', {
      description: 'Deprecated. Use read_vapi with mode search_skills to find public Vapi skills.',
      inputSchema: {
        query: z.string().trim().max(500).default('').describe('Keywords describing the Vapi task, or empty to browse all skills.'),
        limit: z.number().int().min(1).max(30).default(10),
      },
      annotations: readOnly('Search Vapi Skills', true),
    }, ({ query, limit }) => legacyResult(async () => legacySkillResult(await skills.search(query, limit)))),
    server.registerTool('load_skill', {
      description: 'Deprecated. Use read_vapi with mode load_skill to read a public skill or supporting file.',
      inputSchema: {
        name: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(100).describe('Exact skill name from search_skills.'),
        path: z.string().min(1).max(300).default('SKILL.md').describe('File path relative to the skill directory, such as SKILL.md or references/hooks.md.'),
      },
      annotations: readOnly('Load Vapi Skill', true),
    }, ({ name, path }) => legacyResult(async () => legacySkillResult(await skills.load(name, path)))),
    server.registerTool('get_api_schema', {
      description: 'Deprecated. Use read_vapi with mode search_api_schema to find names or get_api_schema to read one schema.',
      inputSchema: {
        name: z.string().optional().describe('Exact schema name to return, e.g. "CreateTransferCallToolDTO" or "TransferPlan"'),
        search: z.string().optional().describe('Case-insensitive text to find schema names, e.g. "transfer". Used when name is not given.'),
      },
      annotations: readOnly('Get API Schema'),
    }, withToolErrorHandling(async ({ name, search }) => {
      if (!name) return createSuccessResponse(await searchApiSchemas(vapiClient, search ?? ''));
      const data = await getApiSchema(vapiClient, name);
      if (!data.similar) return createSuccessResponse(data);
      const suggestions = data.similar.length ? ` Similar names: ${data.similar.join(', ')}` : '';
      return { isError: true, content: [{ type: 'text', text: `No schema named ${redactCredentials(name)}.${suggestions}` }] };
    }, { tool: 'get_api_schema' })),
  ];
}
