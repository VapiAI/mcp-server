import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ErrorCode, McpError, type CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { VapiClient } from '@vapi-ai/server-sdk';
import { z } from 'zod';
import { redactCredentials } from '../../utils/credential-redaction.js';
import { readOnly } from '../annotations.js';
import { withToolErrorHandling } from '../utils.js';
import { getApiSchema, listToolSchemas, searchApiSchemas } from './modes/api-schema.js';
import { callVapiDocs, DOCS_MCP_URL, type DocsRequest } from './modes/docs.js';
import { SkillLookupMiss, type PublicSkills } from './modes/skills.js';

const TOOL = 'read_vapi';
const DOCS_ORIGIN = new URL(DOCS_MCP_URL).origin;
const PAGE_CHARS = 8_000;
const MAX_ANSWER_CHARS = 16_000;

function isDocsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.origin === DOCS_ORIGIN && !url.username && !url.password;
  } catch {
    return false;
  }
}

const modes = [
  'search_skills', 'load_skill', 'search_docs', 'keyword_search', 'fetch_page',
  'ask_docs', 'search_api_schema', 'get_api_schema',
] as const;
type Mode = typeof modes[number];

const inputFields = {
  query: z.string().trim().max(4000).optional().describe('Topic, question, keyword, or schema name fragment. Omit to browse skills or schemas.'),
  name: z.string().trim().min(1).max(160).optional().describe('Exact skill or OpenAPI component name.'),
  path: z.string().min(1).max(300).optional().describe('Supporting file within a skill. Defaults to SKILL.md for load_skill.'),
  url: z.string().trim().max(2000).refine(isDocsUrl, 'Use an absolute HTTPS URL on docs.vapi.ai.').optional().describe('Vapi docs page URL for fetch_page. Use the result URL verbatim.'),
  offset: z.number().int().min(0).optional().describe('For fetch_page, pass the returned nextOffset to continue reading the same URL.'),
  limit: z.number().int().min(1).max(30).optional().describe('Maximum skill matches. Defaults to 10.'),
  topK: z.number().int().min(1).max(20).optional().describe('Maximum docs search hits. Defaults to 8.'),
  additionalQueries: z.array(z.string().trim().min(1).max(200)).max(2).optional().describe('Up to two extra phrases or identifiers for keyword_search.'),
  tool: z.enum(['create_tool', 'update_tool', 'create_assistant', 'update_assistant']).optional().describe('Use the bundled schema for this tool operation.'),
  includeExcerpts: z.boolean().optional().describe('Include longer passages and available code examples with keyword_search.'),
};

type Field = keyof typeof inputFields;
const modeFields: Record<Mode, { required: readonly Field[]; optional?: readonly Field[] }> = {
  search_skills: { required: [], optional: ['query', 'limit'] },
  load_skill: { required: ['name'], optional: ['path'] },
  search_docs: { required: ['query'], optional: ['topK'] },
  keyword_search: { required: ['query'], optional: ['topK', 'additionalQueries', 'includeExcerpts'] },
  fetch_page: { required: ['url'], optional: ['offset'] },
  ask_docs: { required: ['query'] },
  search_api_schema: { required: [], optional: ['query', 'tool'] },
  get_api_schema: { required: ['name'], optional: ['tool'] },
};

const KnowledgeInput = z.strictObject({ mode: z.enum(modes), ...inputFields }).superRefine((input, ctx) => {
  const { required, optional = [] } = modeFields[input.mode];
  for (const field of required) {
    if (!input[field]) ctx.addIssue({ code: 'custom', path: [field], message: `Required for ${input.mode}.` });
  }
  for (const field of Object.keys(inputFields) as Field[]) {
    if (input[field] !== undefined && !required.includes(field) && !optional.includes(field)) {
      ctx.addIssue({ code: 'custom', path: [field], message: `Unsupported for ${input.mode}.` });
    }
  }
  if (input.mode === 'load_skill' && input.name && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(input.name)) {
    ctx.addIssue({ code: 'custom', path: ['name'], message: 'Use an exact name from search_skills.' });
  }
});

function result(mode: Mode, status: 'found' | 'no_evidence', data: Record<string, unknown>, bundledSchema?: unknown): CallToolResult {
  const structuredContent = {
    ...redactCredentials({ mode, status, ...data }),
    // The bundled schema has already had its examples redacted. Preserve its
    // public discriminator mapping, whose keys can resemble credential names.
    ...(bundledSchema === undefined ? {} : { schema: bundledSchema }),
  };
  return { content: [{ type: 'text', text: JSON.stringify(structuredContent) }], structuredContent };
}

const sourceNames = { fern_docs: 'Vapi docs', public_skills: 'Public skills' };

function sourceError(mode: Mode, source: keyof typeof sourceNames, code: string, recovery: string): CallToolResult {
  const error = { tool: TOOL, source, code, outcome: 'failed', recovery };
  return {
    isError: true,
    content: [{ type: 'text', text: `${sourceNames[source]} request failed (${code}). ${recovery}` }],
    structuredContent: { mode, error },
  };
}

function boundDocsAnswer(text: string): string {
  if (text.length <= MAX_ANSWER_CHARS) return text;
  const footnoteDefinitions = /^\[\^[^\]\r\n]+\]:[^\r\n]+/gm;
  const footnotes = text.match(footnoteDefinitions)?.join('\n') ?? '';
  const footer = footnotes && footnotes.length + 2 < MAX_ANSWER_CHARS ? `\n\n${footnotes}` : '';
  const body = text.replace(footnoteDefinitions, '');
  // Oversized footnotes remain available as sourceUrls. Remove their markers from the excerpt.
  const excerpt = footer ? body : body.replace(/\[\^[^\]\r\n]+\]/g, '');
  return excerpt.slice(0, MAX_ANSWER_CHARS - footer.length).trimEnd() + footer;
}

const docsRecovery = {
  searchDocs: 'Try keyword_search with an exact identifier or alternate wording.',
  keywordSearch: 'Try search_docs with the broader topic, or search_api_schema for exact API types.',
  fetchPage: 'Try search_docs or keyword_search to find a current page URL.',
  askDocs: 'Use search_docs or keyword_search, then fetch_page if you need the full source.',
} as const;

async function readDocs(mode: Mode, request: DocsRequest, signal: AbortSignal, offset = 0): Promise<CallToolResult> {
  const recovery = docsRecovery[request.name];
  const docsError = (code: string) => sourceError(mode, 'fern_docs', code, recovery);

  let response: CallToolResult;
  try {
    const upstream = await callVapiDocs(request, signal);
    if (!Array.isArray(upstream.content)) return docsError('DOCS_UPSTREAM_ERROR');
    response = upstream as CallToolResult;
  } catch (error) {
    const timedOut = (error instanceof Error && error.name === 'TimeoutError') ||
      (error instanceof McpError && error.code === ErrorCode.RequestTimeout);
    return docsError(timedOut ? 'DOCS_TIMEOUT' : 'DOCS_REQUEST_FAILED');
  }
  if (response.isError) return docsError('DOCS_UPSTREAM_ERROR');

  if (request.name === 'searchDocs' || request.name === 'keywordSearch') {
    const hits = response.structuredContent?.results;
    const results = Array.isArray(hits) ? hits.filter(hit => typeof hit?.url === 'string' && isDocsUrl(hit.url))
      .slice(0, request.arguments.topK) : [];
    return results.length ? result(mode, 'found', { results }) : result(mode, 'no_evidence', { results, recovery });
  }

  const text = response.content.flatMap(item => item.type === 'text' ? [item.text] : []).join('\n\n').trim();
  if (request.name === 'fetchPage') {
    // Fern returns a canonical URL on success. Missing pages can be plain text with isError unset.
    const sourceUrl = response.structuredContent?.url;
    if (typeof sourceUrl !== 'string' || !isDocsUrl(sourceUrl) || !text) return result(mode, 'no_evidence', { recovery });
    if (offset >= text.length) return result(mode, 'no_evidence', { sourceUrl, recovery: 'Start again at the same URL with offset 0.' });

    const end = offset + PAGE_CHARS;
    const nextOffset = /[\uD800-\uDBFF]/.test(text[end - 1] ?? '') ? end - 1 : end;
    const markdown = text.slice(offset, nextOffset);
    return result(mode, 'found', { sourceUrl, offset, markdown, ...(nextOffset < text.length ? { nextOffset } : {}) });
  }

  // Ask Fern failures can also be plain text. Require a docs citation rather than matching refusal wording.
  const sourceUrls = [...new Set((text.match(/https:\/\/docs\.vapi\.ai\/[^\s<>"')\]]+/g) ?? []).filter(isDocsUrl))];
  return sourceUrls.length
    ? result(mode, 'found', { answer: boundDocsAnswer(text), sourceUrls, truncated: text.length > MAX_ANSWER_CHARS })
    : result(mode, 'no_evidence', { recovery });
}

export function registerKnowledgeTool(server: McpServer, vapiClient: VapiClient, skills: PublicSkills) {
  server.registerTool(TOOL, {
    description: [
      'Search Vapi documentation, read guides and skills, or inspect the OpenAPI reference. Use this tool first for questions about Vapi features, configuration, APIs, and troubleshooting. Choose one mode per call.',
      'Use search_skills (query) for recommended workflows and practices, such as designing assistants or simulation scenarios. Use load_skill (name, optional path) to read the instructions or a supporting file.',
      'search_docs (query) finds ranked sources for a topic; keyword_search (query) finds exact identifiers, fields, or endpoints and can return examples.',
      'fetch_page (url) reads source Markdown. Use it when snippets lack needed details or the user asks for a page. Continue with nextOffset as needed. Cite source URLs.',
      'ask_docs (query) requests a slower AI synthesis for broad orientation. If it yields no usable evidence, use source search.',
      'search_api_schema (query) finds OpenAPI components. Use get_api_schema (name) for fields and enums. Pass tool=create_tool, update_tool, create_assistant or update_assistant for the bundled contracts those tools validate against, and reuse tool when following referencedSchemas. Use docs for endpoint guidance.',
      'Look up product details yourself. Ask the user only for a missing fact or choice specific to their task. Send no credentials or private customer data to knowledge sources.',
    ].join(' '),
    inputSchema: KnowledgeInput,
    annotations: readOnly('Read Vapi', true),
  }, withToolErrorHandling(async (input: z.output<typeof KnowledgeInput>, { signal }: { signal: AbortSignal }) => {
    // Mode validation above establishes which optional discovery fields are required for dispatch.
    const { mode, query = '', name, path = 'SKILL.md', url, offset, limit = 10, topK = 8, additionalQueries, includeExcerpts, tool } = input;
    switch (mode) {
      case 'search_skills':
      case 'load_skill': {
        try {
          if (mode === 'load_skill') return result(mode, 'found', await skills.load(name!, path));
          const data = await skills.search(query, limit);
          return data.total ? result(mode, 'found', data) : result(mode, 'no_evidence', { ...data, recovery: 'Try a broader skill query or search_docs.' });
        } catch (error) {
          if (error instanceof SkillLookupMiss) return result(mode, 'no_evidence', { recovery: error.message });
          return sourceError(mode, 'public_skills', 'SKILLS_REQUEST_FAILED', 'Try again later or use search_docs.');
        }
      }
      case 'search_docs':
        return readDocs(mode, { name: 'searchDocs', arguments: { query, topK } }, signal);
      case 'keyword_search':
        return readDocs(mode, { name: 'keywordSearch', arguments: { query, topK, additionalQueries, includeExcerpts } }, signal);
      case 'fetch_page':
        return readDocs(mode, { name: 'fetchPage', arguments: { path: url! } }, signal, offset);
      case 'ask_docs':
        return readDocs(mode, { name: 'askDocs', arguments: { query } }, signal);
      case 'search_api_schema': {
        if (tool && !query) return result(mode, 'found', listToolSchemas(tool));
        const data = await searchApiSchemas(vapiClient, query, tool);
        return data.total ? result(mode, 'found', data) : result(mode, 'no_evidence', { ...data, recovery: 'Try a shorter component name fragment or keyword_search.' });
      }
      case 'get_api_schema': {
        const data = await getApiSchema(vapiClient, name!, tool);
        return 'name' in data ? result(mode, 'found', data, tool ? data.schema : undefined) : result(mode, 'no_evidence', { ...data, recovery: 'Use search_api_schema to find an exact component name.' });
      }
    }
  }, { tool: TOOL }));
}
