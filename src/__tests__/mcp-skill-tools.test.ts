import { afterAll, beforeAll, beforeEach, describe, expect, test } from '@jest/globals';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { VapiClient } from '@vapi-ai/server-sdk';
import { registerAllTools } from '../tools/index.js';
import { parseSkillMarkdown } from '../tools/skill-markdown.js';
import { transformUpdateAssistantInput } from '../transformers/index.js';

const ASSISTANT = '00000000-0000-4000-8000-0000000000a1';
const SKILL = '00000000-0000-4000-8000-0000000000b1';
const SKILL_2 = '00000000-0000-4000-8000-0000000000b2';
const SKILL_3 = '00000000-0000-4000-8000-0000000000b3';
const NOW = '2026-12-17T20:00:00.000Z';

type Recorded = { method: string; path: string; query: Record<string, string[]>; body?: unknown };
type Route = (request: Recorded) => Response;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const apiSkill = (id = SKILL, extra: object = {}) => ({
  id, orgId: '00000000-0000-4000-8000-0000000000f1', name: 'reschedule-appointment',
  description: 'Use when the caller wants to move an appointment.',
  content: '## Steps\n1. Confirm the caller.', toolNames: ['move_appointment'],
  metadata: null, latestVersion: 'v1', createdAt: NOW, updatedAt: NOW, ...extra,
});

const SKILL_MD = [
  '---',
  'name: reschedule-appointment',
  'description: Use when the caller wants to move an appointment.',
  'license: MIT',
  'allowed-tools: Read',
  '---',
  '',
  '## Steps',
  '1. Confirm the caller.',
  '',
].join('\r\n');

const storedAssistant = (model: object) => ({
  id: ASSISTANT, orgId: '00000000-0000-4000-8000-0000000000f1', name: 'Front desk', createdAt: NOW, updatedAt: NOW,
  model: { provider: 'openai', model: 'gpt-4.1', messages: [{ role: 'system', content: 'Be brief.' }], ...model },
  voice: { provider: 'vapi', voiceId: 'Elliot' },
  transcriber: { provider: 'deepgram', model: 'nova-3' },
});

describe('assistant skill tools', () => {
  let client: Client;
  let server: McpServer;
  let requests: Recorded[];
  let routes: Record<string, Route>;

  beforeAll(async () => {
    const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const query: Record<string, string[]> = {};
      for (const [key, value] of url.searchParams) (query[key] ??= []).push(value);
      const request: Recorded = {
        method: init?.method ?? 'GET',
        path: url.pathname,
        query,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      };
      requests.push(request);
      const route = routes[`${request.method} ${request.path}`];
      return route ? route(request) : json({ message: `unexpected ${request.method} ${request.path}` }, 500);
    };
    // The SDK default retries stay on, so the tests show writes opting out.
    const vapi = new VapiClient({ token: 'synthetic-token', baseUrl: 'https://api.vapi.test', fetch });
    server = new McpServer({ name: 'skill-test', version: 'test' });
    registerAllTools(server, vapi, { skills: true });
    client = new Client({ name: 'skill-test-client', version: 'test' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
  });

  afterAll(async () => {
    await client.close();
    await server.close();
  });

  beforeEach(() => {
    requests = [];
    routes = {};
  });

  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args });
    const text = (result.content as Array<{ type: string; text: string }>)[0].text;
    return { result, text, data: result.isError ? undefined : JSON.parse(text) };
  };
  const errorOf = (result: unknown) =>
    ((result as { structuredContent?: unknown }).structuredContent as { error: Record<string, unknown> }).error;
  const structured = (result: unknown) => (result as { structuredContent: Record<string, unknown> }).structuredContent;

  describe('create_assistant_skill', () => {
    test('imports a SKILL.md the way the dashboard does', async () => {
      routes['POST /skill'] = ({ body }) => json(apiSkill(SKILL, { ...(body as object), toolNames: ['move_appointment'] }), 201);
      const { data } = await call('create_assistant_skill', { skillMd: SKILL_MD, toolNames: ['move_appointment'] });
      expect(requests).toHaveLength(1);
      expect(requests[0].body).toEqual({
        name: 'reschedule-appointment',
        description: 'Use when the caller wants to move an appointment.',
        content: '## Steps\n1. Confirm the caller.',
        metadata: { license: 'MIT' },
        toolNames: ['move_appointment'],
      });
      expect(data).toEqual({
        id: SKILL, name: 'reschedule-appointment', description: 'Use when the caller wants to move an appointment.',
        toolNames: ['move_appointment'], latestVersion: 'v1', createdAt: NOW, updatedAt: NOW,
        metadata: { license: 'MIT' }, contentLength: 31,
        importNotes: ['allowed-tools was not imported. Set the tools this skill holds with toolNames.'],
      });
    });

    test('creates from fields', async () => {
      routes['POST /skill'] = () => json(apiSkill(), 201);
      await call('create_assistant_skill', { name: 'reschedule-appointment', description: 'Moves appointments.', content: 'Steps.' });
      expect(requests[0].body).toEqual({ name: 'reschedule-appointment', description: 'Moves appointments.', content: 'Steps.' });
    });

    test.each([
      [{ name: 'reschedule-appointment', description: 'Moves appointments.' }, 'content: Required unless you pass skillMd.'],
      [{ skillMd: SKILL_MD, name: 'other' }, 'name: skillMd already sets this'],
      [{ skillMd: SKILL_MD.replace('reschedule-appointment', 'Reschedule Appointment') }, 'skillMd: Frontmatter name: Use lowercase letters'],
      [{ skillMd: '## Steps' }, 'skillMd: Start the file with YAML frontmatter'],
      [{ skillMd: '---\nname: a\n---\nBody' }, 'skillMd: The frontmatter must include name and description as text.'],
      [{ name: 'a', description: 'b', content: 'c', toolNames: ['load_skill'] }, 'load_skill is reserved'],
    ])('refuses %j before calling Vapi', async (args, message) => {
      const { result, text } = await call('create_assistant_skill', args);
      expect(result.isError).toBe(true);
      expect(text).toContain(message);
      expect(requests).toHaveLength(0);
    });

    test('sends a create once and explains a name conflict', async () => {
      routes['POST /skill'] = () => json({ error: 'skill_name_conflict', message: 'A skill with this name exists.' }, 409);
      const { result } = await call('create_assistant_skill', { skillMd: SKILL_MD });
      expect(requests).toHaveLength(1);
      expect(errorOf(result)).toEqual(expect.objectContaining({
        status: 409, recovery: expect.stringContaining('update_assistant_skill'),
      }));
    });

    test('does not retry a create whose outcome is unknown', async () => {
      routes['POST /skill'] = () => json({}, 503);
      const { result } = await call('create_assistant_skill', { skillMd: SKILL_MD });
      expect(requests).toHaveLength(1);
      expect(errorOf(result)).toEqual(expect.objectContaining({
        status: 503, outcome: 'uncertain', recovery: expect.stringContaining('list_assistant_skills'),
      }));
    });

    test('points a 403 at private beta access', async () => {
      routes['POST /skill'] = () => new Response('Skills are not enabled for your organization.', { status: 403 });
      const { result } = await call('create_assistant_skill', { skillMd: SKILL_MD });
      expect(errorOf(result)).toEqual(expect.objectContaining({
        status: 403, recovery: expect.stringContaining('private-beta-access'),
      }));
    });
  });

  describe('update_assistant_skill', () => {
    test('sends only the fields to change', async () => {
      routes[`PATCH /skill/${SKILL}`] = () => json(apiSkill(SKILL, { description: 'New.' }));
      const { data } = await call('update_assistant_skill', { id: SKILL, description: 'New.', toolNames: null });
      expect(requests).toHaveLength(1);
      expect(requests[0].body).toEqual({ description: 'New.', toolNames: null });
      expect(data.description).toBe('New.');
    });

    test('replaces the skill from a SKILL.md, clearing metadata the file lacks', async () => {
      routes[`PATCH /skill/${SKILL}`] = () => json(apiSkill());
      await call('update_assistant_skill', { id: SKILL, skillMd: SKILL_MD.replace('license: MIT\r\n', '') });
      expect(requests[0].body).toEqual({
        name: 'reschedule-appointment',
        description: 'Use when the caller wants to move an appointment.',
        content: '## Steps\n1. Confirm the caller.',
        metadata: null,
      });
    });

    test('refuses an update with nothing to change', async () => {
      const { result, text } = await call('update_assistant_skill', { id: SKILL });
      expect(result.isError).toBe(true);
      expect(text).toContain('Pass at least one field to change');
      expect(requests).toHaveLength(0);
    });

    test('explains a missing skill', async () => {
      routes[`PATCH /skill/${SKILL}`] = () => json({ message: 'Not Found' }, 404);
      const { result } = await call('update_assistant_skill', { id: SKILL, content: 'Steps.' });
      expect(errorOf(result)).toEqual(expect.objectContaining({ status: 404, recovery: expect.stringContaining('list_assistant_skills') }));
    });
  });

  describe('get_assistant_skill', () => {
    test('returns the instructions', async () => {
      routes[`GET /skill/${SKILL}`] = () => json(apiSkill(SKILL, { metadata: { license: 'MIT' } }));
      const { data } = await call('get_assistant_skill', { id: SKILL });
      expect(data).toEqual({
        id: SKILL, name: 'reschedule-appointment', description: 'Use when the caller wants to move an appointment.',
        toolNames: ['move_appointment'], latestVersion: 'v1', createdAt: NOW, updatedAt: NOW,
        metadata: { license: 'MIT' }, content: '## Steps\n1. Confirm the caller.',
      });
    });
  });

  describe('list_assistant_skills', () => {
    test('lists the organization\'s skills a page at a time', async () => {
      routes['GET /skill'] = () => json({
        results: [apiSkill(), apiSkill(SKILL_2, { name: 'refund-policy', toolNames: null, latestVersion: null })],
        metadata: { itemsPerPage: 2, totalItems: 3, currentPage: 1 },
      });
      const { result, data } = await call('list_assistant_skills', { limit: 2 });
      expect(requests[0].query).toEqual({ page: ['1'], limit: ['2'] });
      expect(data.map((skill: { name: string }) => skill.name)).toEqual(['reschedule-appointment', 'refund-policy']);
      expect(data[1]).toEqual(expect.objectContaining({ toolNames: [], latestVersion: null }));
      expect(data[0]).not.toHaveProperty('content');
      expect(structured(result).pagination).toEqual({ page: 1, limit: 2, totalItems: 3, hasMore: true, nextPage: 2 });
    });

    test('lists an assistant\'s skills with the version each uses', async () => {
      routes[`GET /assistant/${ASSISTANT}`] = () => json(storedAssistant({
        skillIds: [SKILL, SKILL_2, SKILL],
        skillRefs: [{ skillId: SKILL_2, version: 'v2' }, { skillId: SKILL_3, version: 'v1' }],
      }));
      routes[`GET /skill/${SKILL}`] = () => json(apiSkill());
      routes[`GET /skill/${SKILL_2}`] = () => json(apiSkill(SKILL_2, { name: 'refund-policy' }));
      routes[`GET /skill/${SKILL_3}`] = () => json({ message: 'Not Found' }, 404);
      const { result, data } = await call('list_assistant_skills', { assistantId: ASSISTANT });
      expect(data.map(({ id, uses, unavailable }: Record<string, unknown>) => ({ id, uses, ...(unavailable ? { unavailable } : {}) }))).toEqual([
        { id: SKILL_2, uses: 'v2' },
        { id: SKILL_3, uses: 'v1', unavailable: 'Not found in the organization.' },
        { id: SKILL, uses: 'latest' },
      ]);
      expect(structured(result)).toEqual(expect.objectContaining({ assistantId: ASSISTANT, pagination: { hasMore: false, nextPage: null } }));
    });
  });

  describe('assistant tools', () => {
    test('update_assistant attaches skills and keeps the rest of the model', async () => {
      routes[`GET /assistant/${ASSISTANT}`] = () => json(storedAssistant({ toolIds: ['tool-1'] }));
      routes[`PATCH /assistant/${ASSISTANT}`] = ({ body }) => json({ ...storedAssistant({}), ...(body as object) });
      const { data } = await call('update_assistant', {
        id: ASSISTANT, skillIds: [SKILL], skillRefs: [{ skillId: SKILL_2, version: 'v2' }],
      });
      const patch = requests.find(request => request.method === 'PATCH')!;
      expect(patch.body).toEqual({
        model: {
          provider: 'openai', model: 'gpt-4.1', messages: [{ role: 'system', content: 'Be brief.' }], toolIds: ['tool-1'],
          skillIds: [SKILL], skillRefs: [{ skillId: SKILL_2, version: 'v2' }],
        },
      });
      expect(data).toEqual(expect.objectContaining({ skillIds: [SKILL], skillRefs: [{ skillId: SKILL_2, version: 'v2' }] }));
    });

    test('update_assistant detaches every skill with an empty list', async () => {
      routes[`GET /assistant/${ASSISTANT}`] = () => json(storedAssistant({ skillIds: [SKILL] }));
      routes[`PATCH /assistant/${ASSISTANT}`] = ({ body }) => json({ ...storedAssistant({}), ...(body as object) });
      const { data } = await call('update_assistant', { id: ASSISTANT, skillIds: [] });
      const patch = requests.find(request => request.method === 'PATCH')!;
      expect((patch.body as { model: { skillIds: unknown } }).model.skillIds).toEqual([]);
      expect(data).not.toHaveProperty('skillIds');
    });

    test('create_assistant attaches skills', async () => {
      routes['POST /assistant'] = ({ body }) => json({ ...storedAssistant({}), ...(body as object) }, 201);
      await call('create_assistant', { name: 'Front desk', skillIds: [SKILL] });
      expect((requests[0].body as { model: { skillIds: unknown } }).model.skillIds).toEqual([SKILL]);
    });

    test('llm.skillIds points to skillIds', async () => {
      const { result, text } = await call('update_assistant', { id: ASSISTANT, llm: { provider: 'openai', model: 'gpt-4.1', skillIds: [SKILL] } });
      expect(result.isError).toBe(true);
      expect(text).toContain('llm.skillIds: Pass skill IDs in skillIds instead.');
    });
  });
});

describe('transformUpdateAssistantInput', () => {
  test('keeps skills when the LLM provider changes', () => {
    const existing = storedAssistant({ skillIds: [SKILL], skillRefs: [{ skillId: SKILL_2, version: 'v2' }], temperature: 0.2 });
    const update = transformUpdateAssistantInput(
      { id: ASSISTANT, llm: { provider: 'anthropic', model: 'claude-sonnet-4-5' } } as never,
      existing as never,
    ) as unknown as { model: Record<string, unknown> };
    expect(update.model).toEqual({
      provider: 'anthropic', model: 'claude-sonnet-4-5', messages: [{ role: 'system', content: 'Be brief.' }],
      skillIds: [SKILL], skillRefs: [{ skillId: SKILL_2, version: 'v2' }],
    });
  });
});

describe('parseSkillMarkdown', () => {
  test('keeps other frontmatter as metadata and drops unsafe keys', () => {
    const parsed = parseSkillMarkdown('﻿---\nname: a\ndescription: b\nmetadata:\n  author: me\n__proto__: x\n---\n\n\nRun scripts/setup.sh\n\n');
    expect(parsed).toEqual({
      ok: true,
      skill: { name: 'a', description: 'b', content: 'Run scripts/setup.sh', metadata: { metadata: { author: 'me' } } },
      notes: ['The instructions mention scripts/. Vapi does not run scripts or read other files from the skill folder.'],
    });
  });

  test('refuses duplicate keys', () => {
    expect(parseSkillMarkdown('---\nname: a\nname: b\ndescription: c\n---\nBody')).toEqual({
      ok: false, error: 'Could not parse the YAML frontmatter. Check its formatting and remove duplicate keys.',
    });
  });
});
