import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, jest, test } from '@jest/globals';
import { Ajv } from 'ajv';
import addFormats from 'ajv-formats';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { VapiClient } from '@vapi-ai/server-sdk';
import { registerAllTools } from '../tools/index.js';

const fixtureUrl = new URL('./fixtures/tools-list-skills.json', import.meta.url);
const readFixture = (url: URL) => JSON.parse(readFileSync(url, 'utf8'));
const defaultCatalog: Array<{ name: string; inputSchema: { properties: Record<string, unknown> } }> =
  readFixture(new URL('./fixtures/tools-list.json', import.meta.url));

const sortObjectKeys = (value: unknown): unknown => Array.isArray(value)
  ? value.map(sortObjectKeys)
  : value !== null && typeof value === 'object'
    ? Object.fromEntries(Object.entries(value)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, nested]) => [key, sortObjectKeys(nested)]))
    : value;

const SKILL_TOOLS = ['create_assistant_skill', 'get_assistant_skill', 'list_assistant_skills', 'update_assistant_skill'];

// The default catalogue's rules live in mcp-tools-list.test.ts, which stays
// unchanged. This covers what the skills option adds on top of it.
describe('skills tools/list', () => {
  test('adds 4 skill tools and the skill fields of the assistant writes, without calling Vapi', async () => {
    const fetch = jest.fn();
    const server = new McpServer({ name: 'skills-catalog', version: '0.0.0' });
    registerAllTools(server, { fetch } as unknown as VapiClient, { skills: true });
    const client = new Client({ name: 'skills-catalog-client', version: '0.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    try {
      const { tools } = await client.listTools();
      expect(tools).toHaveLength(defaultCatalog.length + SKILL_TOOLS.length);
      const defaultNames = new Set(defaultCatalog.map(tool => tool.name));
      // The coding-agent search_skills and load_skill keep their names.
      expect(SKILL_TOOLS.filter(name => defaultNames.has(name))).toEqual([]);
      expect(tools.filter(tool => defaultNames.has(tool.name)).map(tool => tool.name).sort())
        .toEqual([...defaultNames].sort());

      // create_assistant and update_assistant gain exactly skillIds and skillRefs.
      const skillFields: Record<string, unknown> = {};
      for (const name of ['create_assistant', 'update_assistant']) {
        const listed = tools.find(tool => tool.name === name)!;
        const base = defaultCatalog.find(tool => tool.name === name)!;
        const { skillIds, skillRefs, ...rest } = listed.inputSchema.properties as Record<string, unknown>;
        expect(sortObjectKeys(rest)).toEqual(base.inputSchema.properties);
        skillFields[name] = sortObjectKeys({ skillIds, skillRefs });
      }
      expect(skillFields.create_assistant).toEqual(skillFields.update_assistant);

      const added = tools.filter(tool => !defaultNames.has(tool.name));
      const catalog = {
        assistantSkillFields: skillFields.update_assistant,
        tools: added.map(({ name, description, inputSchema }) => ({ name, description, inputSchema: sortObjectKeys(inputSchema) }))
          .sort((left, right) => (left.name < right.name ? -1 : 1)),
      };
      if (process.env.UPDATE_TOOLS_LIST_FIXTURE === '1') {
        writeFileSync(fixtureUrl, `${JSON.stringify(catalog, null, 2)}\n`);
      } else {
        expect(catalog).toEqual(readFixture(fixtureUrl));
      }

      const writes = ['create_assistant_skill', 'update_assistant_skill'];
      for (const { name, annotations } of added) {
        expect({ name, annotations }).toEqual({ name, annotations: expect.objectContaining({
          title: expect.any(String),
          readOnlyHint: !writes.includes(name),
          destructiveHint: name === 'update_assistant_skill',
          openWorldHint: false,
        }) });
      }

      const ajv = new Ajv({ strict: false });
      addFormats.default(ajv);
      const id = '00000000-0000-4000-8000-000000000001';
      const validArguments: Record<string, object> = {
        list_assistant_skills: { assistantId: id },
        get_assistant_skill: { id },
        create_assistant_skill: { skillMd: '---\nname: a\ndescription: b\n---\nBody', toolNames: ['move_appointment'] },
        update_assistant_skill: { id, content: 'Steps.', toolNames: null, metadata: null },
      };
      for (const tool of added) {
        expect({ name: tool.name, valid: ajv.compile(tool.inputSchema)(validArguments[tool.name]) })
          .toEqual({ name: tool.name, valid: true });
      }
      const updateAssistant = tools.find(tool => tool.name === 'update_assistant')!;
      expect(ajv.compile(updateAssistant.inputSchema)({ id, skillIds: [id], skillRefs: [{ skillId: id, version: 'v2' }] })).toBe(true);
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      await client.close();
      await server.close();
    }
  });
});
