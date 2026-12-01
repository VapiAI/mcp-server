import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { PublicSkills } from '../knowledge/skills.js';
import { readOnly } from './annotations.js';

async function knowledgeResult(action: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await action();
  } catch (error) {
    return { isError: true, content: [{ type: 'text', text: `Knowledge request failed: ${error instanceof Error ? error.message : 'Unknown upstream error'}` }] };
  }
}

function jsonResult(data: object): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data as Record<string, unknown> };
}

export function registerSkillTools(server: McpServer) {
  const skills = new PublicSkills();
  server.registerTool('search_skills', {
    description: 'Find public Vapi reference documentation by matching keywords against skill names, descriptions, and SKILL.md contents. Omit query to browse. Returns matching names, descriptions, and source URLs. Pass a returned name to load_skill to read the documentation.',
    inputSchema: {
      query: z.string().trim().max(500).default('').describe('Keywords describing the Vapi task, or empty to browse all skills.'),
      limit: z.number().int().min(1).max(30).default(10),
    }, annotations: readOnly('Search Vapi Skills', true),
  }, ({ query, limit }) => knowledgeResult(async () => jsonResult(await skills.search(query, limit))));

  server.registerTool('load_skill', {
    description: 'Read a public Vapi skill file as reference documentation for a Vapi task. Omit path to read SKILL.md, or pass a relative path from the returned files list to read a supporting file. Returns the file contents and source URL.',
    inputSchema: {
      name: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(100).describe('Exact skill name from search_skills.'),
      path: z.string().min(1).max(300).default('SKILL.md').describe('File path relative to the skill directory, such as SKILL.md or references/hooks.md.'),
    }, annotations: readOnly('Load Vapi Skill', true),
  }, ({ name, path }) => knowledgeResult(async () => jsonResult(await skills.load(name, path))));
}
