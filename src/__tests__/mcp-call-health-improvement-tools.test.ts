import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from '@jest/globals';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { VapiClient } from '@vapi-ai/server-sdk';
import { CALL_HEALTH_IMPROVEMENTS_DOCS_URL } from '../tools/call-health-improvement-common.js';
import { registerAllTools } from '../tools/index.js';

const ASSISTANT = '00000000-0000-4000-8000-0000000000a1';
const ISSUE = '00000000-0000-4000-8000-0000000000c1';
const IMPROVEMENT = '00000000-0000-4000-8000-0000000000f1';
const STEP = '00000000-0000-4000-8000-0000000000f2';
const LOCK = '00000000-0000-4000-8000-0000000000f3';
const ADVICE = '00000000-0000-4000-8000-0000000000f4';
const ATTACHMENT = '00000000-0000-4000-8000-0000000000f5';
const VERSION_ID = '00000000-0000-4000-8000-0000000000f6';
const actor = { type: 'api_key', id: null, email: null };
const createdAt = '2026-12-18T10:00:00.000Z';

// A version as the API returns it. The three fields whose names the
// credential redaction would mask are filled in.
const version = (label: string, extra: object = {}) => ({
  id: VERSION_ID, improvementId: IMPROVEMENT, version: label, parentVersion: null, state: 'to_do', draftingStage: null,
  issueIds: [ISSUE], title: 'Confirm the time', steps: [{ id: STEP, stepNumber: 1 }],
  questionsForAuthor: [{ questionText: 'Which hours?', whyTheAnswerMatters: 'Sets the rule.', issueIds: [ISSUE] }],
  evidence: [{ citedByStatement: 'root_cause', stance: 'supports', issueIds: [ISSUE], call: null, benchmarkKey: 'b-1', knowledgeEntryKey: null }],
  result: null, actor, createdAt, ...extra,
});
const improvement = (...versions: object[]) => ({ id: IMPROVEMENT, assistantId: ASSISTANT, actor, createdAt, versions });
const versionOut = (label: string, extra: object = {}) => {
  const { questionsForAuthor, evidence, ...rest } = version(label, extra);
  return {
    ...rest, questions: questionsForAuthor,
    evidence: evidence.map(({ benchmarkKey, knowledgeEntryKey, ...citation }) => ({ ...citation, benchmark: benchmarkKey, knowledgeEntry: knowledgeEntryKey })),
  };
};
const lock = { id: LOCK, lockedLever: 'model', lockedToolId: null, lockOperator: 'equals', lockValue: 'gpt-4o', attachedToAssistantIds: [], actor, createdAt };
const advice = { id: ADVICE, adviceText: 'Never promise a callback time.', attachedToAssistantIds: [], actor, createdAt };
const attachment = { id: ATTACHMENT, assistantId: ASSISTANT, configurationLockId: LOCK, writingAdviceId: null,
  configurationLock: lock, writingAdvice: null, detachedAt: null, actor, createdAt };
const limits = { draftingAtOnce: { limit: 2, used: 0 }, askedInLast24Hours: { limit: 60, used: 3, nextSlotAt: null } };

const steps = [{ id: STEP, appliedAssistantVersionId: VERSION_ID }];
const lockBody = { lockedLever: 'model', lockOperator: 'equals', lockValue: 'gpt-4o' };
const requestBody = { assistantId: ASSISTANT, issueIds: [ISSUE], requestText: 'Keep the greeting.' };
const versionBody = { changeRequestReason: 'smaller_change', requestText: 'Only the prompt.', parentVersion: 'v1' };
const attachBody = { assistantId: ASSISTANT, configurationLockId: LOCK };
const IMPROVEMENT_PATH = `/call-health/improvement/${IMPROVEMENT}`;

// Every mounted route of CallHealthImprovementController and
// CallHealthConstraintController (VapiAI/vapi main at 0eaf84e3dd), with the
// one call that reaches it. `answers` lists, in order, each request the call
// must make and what the API answers; `body` is what the first request sends.
type Row = {
  route: string; tool: string; args: Record<string, unknown>;
  answers: Record<string, unknown>; body?: unknown; query?: object; returns?: unknown;
};
const routes: Row[] = [
  { route: 'GET assistant/:id/improvement', tool: 'list_call_health_improvements', args: { assistantId: ASSISTANT },
    answers: { [`GET /call-health/assistant/${ASSISTANT}/improvement`]: { results: [improvement(version('v1'))] } },
    returns: { results: [improvement(versionOut('v1'))] } },
  { route: 'GET improvement/:id', tool: 'get_call_health_improvement', args: { id: IMPROVEMENT },
    answers: { [`GET ${IMPROVEMENT_PATH}`]: improvement(version('v1'), version('v2')), [`GET ${IMPROVEMENT_PATH}/versions/v2`]: version('v2', { issues: [] }) },
    returns: { improvement: improvement(versionOut('v1'), versionOut('v2')), version: versionOut('v2', { issues: [] }) } },
  { route: 'GET improvement/:id/versions/:version', tool: 'get_call_health_improvement', args: { id: IMPROVEMENT, version: 'v1' },
    answers: { [`GET ${IMPROVEMENT_PATH}/versions/v1`]: version('v1') }, returns: { version: versionOut('v1') } },
  { route: 'GET improvement/limit', tool: 'get_call_health_improvement_limits', args: {}, answers: { 'GET /call-health/improvement/limit': limits } },
  { route: 'GET configuration-lock', tool: 'list_call_health_configuration_locks', args: {}, answers: { 'GET /call-health/configuration-lock': { results: [lock] } } },
  { route: 'GET configuration-lock/:id', tool: 'get_call_health_configuration_lock', args: { id: LOCK }, answers: { [`GET /call-health/configuration-lock/${LOCK}`]: lock } },
  { route: 'GET writing-advice', tool: 'list_call_health_writing_advice', args: {}, answers: { 'GET /call-health/writing-advice': { results: [advice] } } },
  { route: 'GET writing-advice/:id', tool: 'get_call_health_writing_advice', args: { id: ADVICE }, answers: { [`GET /call-health/writing-advice/${ADVICE}`]: advice } },
  { route: 'GET constraint-attachment', tool: 'list_call_health_constraint_attachments', args: { assistantId: ASSISTANT, configurationLockId: LOCK },
    answers: { 'GET /call-health/constraint-attachment': { results: [attachment] } }, query: { assistantId: [ASSISTANT], configurationLockId: [LOCK] } },
  { route: 'GET constraint-attachment/:id', tool: 'get_call_health_constraint_attachment', args: { id: ATTACHMENT },
    answers: { [`GET /call-health/constraint-attachment/${ATTACHMENT}`]: attachment } },
  { route: 'POST improvement', tool: 'create_call_health_improvement', args: requestBody, body: requestBody,
    answers: { 'POST /call-health/improvement': improvement(version('v1', { state: 'drafting' })) }, returns: improvement(versionOut('v1', { state: 'drafting' })) },
  { route: 'POST improvement/:id/versions', tool: 'create_call_health_improvement_version', args: { id: IMPROVEMENT, ...versionBody }, body: versionBody,
    answers: { [`POST ${IMPROVEMENT_PATH}/versions`]: version('v2', { state: 'drafting' }) }, returns: versionOut('v2', { state: 'drafting' }) },
  { route: 'PATCH improvement/:id/versions/:version', tool: 'report_call_health_improvement_steps', args: { id: IMPROVEMENT, version: 'v1', steps }, body: { steps },
    answers: { [`PATCH ${IMPROVEMENT_PATH}/versions/v1`]: version('v1', { state: 'done' }) }, returns: versionOut('v1', { state: 'done' }) },
  { route: 'POST configuration-lock', tool: 'create_call_health_configuration_lock', args: lockBody, body: lockBody, answers: { 'POST /call-health/configuration-lock': lock } },
  { route: 'DELETE configuration-lock/:id', tool: 'delete_call_health_configuration_lock', args: { id: LOCK },
    answers: { [`DELETE /call-health/configuration-lock/${LOCK}`]: { id: LOCK, deleted: true } } },
  { route: 'POST writing-advice', tool: 'create_call_health_writing_advice', args: { adviceText: advice.adviceText }, body: { adviceText: advice.adviceText },
    answers: { 'POST /call-health/writing-advice': advice } },
  { route: 'DELETE writing-advice/:id', tool: 'delete_call_health_writing_advice', args: { id: ADVICE },
    answers: { [`DELETE /call-health/writing-advice/${ADVICE}`]: { id: ADVICE, deleted: true } } },
  { route: 'POST constraint-attachment', tool: 'attach_call_health_constraint', args: attachBody, body: attachBody, answers: { 'POST /call-health/constraint-attachment': attachment } },
  { route: 'DELETE constraint-attachment/:id', tool: 'detach_call_health_constraint', args: { id: ATTACHMENT },
    answers: { [`DELETE /call-health/constraint-attachment/${ATTACHMENT}`]: { ...attachment, detachedAt: createdAt } } },
];
const writes = routes.filter(row => !/^(list|get)_/.test(row.tool));

type Recorded = { method: string; path: string; query: Record<string, string[]>; body?: unknown };

describe('call health improvement tools', () => {
  let client: Client;
  let server: McpServer;
  let requests: Recorded[];
  let respond: (request: Recorded) => Response;

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  beforeAll(async () => {
    const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const query: Record<string, string[]> = {};
      for (const [key, value] of url.searchParams) (query[key] ??= []).push(value);
      const request: Recorded = {
        method: init?.method ?? 'GET', path: url.pathname, query,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      };
      requests.push(request);
      return respond(request);
    };
    // The SDK default retries stay on, so the tests show writes opting out.
    const vapi = new VapiClient({ token: 'synthetic-token', baseUrl: 'https://api.vapi.test', fetch });
    server = new McpServer({ name: 'improvement-test', version: 'test' });
    registerAllTools(server, vapi, { callHealth: true });
    client = new Client({ name: 'improvement-test-client', version: 'test' });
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
    respond = () => json({ message: 'unexpected request' }, 500);
  });

  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args });
    const text = (result.content as Array<{ type: string; text: string }>)[0].text;
    return { result, text, data: result.isError ? undefined : JSON.parse(text) };
  };
  const errorOf = (result: unknown) =>
    ((result as { structuredContent?: unknown }).structuredContent as { error: Record<string, unknown> }).error;

  describe('coverage: one call per mounted route', () => {
    test('the table names 19 different routes and 18 different tools', () => {
      expect(new Set(routes.map(row => row.route)).size).toBe(19);
      expect(new Set(routes.map(row => row.tool)).size).toBe(18);
    });

    test.each(routes)('$route', async (row) => {
      respond = request => json(row.answers[`${request.method} ${request.path}`] ?? { message: 'unexpected request' },
        `${request.method} ${request.path}` in row.answers ? 200 : 500);
      const { text, data } = await call(row.tool, row.args);
      expect(requests.map(request => `${request.method} ${request.path}`)).toEqual(Object.keys(row.answers));
      expect(requests[0].body).toEqual(row.body);
      expect(requests[0].query).toEqual(row.query ?? {});
      expect(data).toEqual(row.returns ?? Object.values(row.answers)[0]);
      expect(text).not.toContain('[REDACTED]');
    });
  });

  describe('access, the same words from every tool', () => {
    test.each(routes)('$tool explains a 403 from $route as early access and links the access form', async (row) => {
      respond = () => json({ statusCode: 403, message: 'Call Health improvements are not enabled for your organization.' }, 403);
      const { result } = await call(row.tool, row.args);
      expect(errorOf(result)).toEqual(expect.objectContaining({
        status: 403, outcome: 'failed', recovery: expect.stringContaining(CALL_HEALTH_IMPROVEMENTS_DOCS_URL),
      }));
      expect(errorOf(result).recovery).toContain('early access');
    });

    test.each(routes)('$tool explains a 404 from $route as not using Call Health, or not found', async (row) => {
      respond = () => json({}, 404);
      const { result } = await call(row.tool, row.args);
      expect(errorOf(result)).toEqual(expect.objectContaining({ status: 404, recovery: expect.stringContaining('does not use Call Health') }));
    });

    test('a read explains a 503 as the enrollment check failing', async () => {
      respond = () => json({}, 503);
      const { result } = await call('list_call_health_configuration_locks', {});
      expect(errorOf(result)).toEqual(expect.objectContaining({ status: 503, recovery: expect.stringContaining('could not be read') }));
    });

    test('the docs link is the improvements page', () => {
      expect(CALL_HEALTH_IMPROVEMENTS_DOCS_URL).toBe('https://docs.vapi.ai/observability/call-health-improvements');
    });
  });

  describe('writes', () => {
    test.each(writes)('$tool is sent once', async (row) => {
      respond = () => json({}, 503);
      const { result } = await call(row.tool, row.args);
      expect(requests).toHaveLength(1);
      expect(errorOf(result)).toEqual(expect.objectContaining({ outcome: 'uncertain' }));
    });

    test('a lost request points at the list before asking again, and at the limits', async () => {
      respond = () => json({}, 503);
      const { result } = await call('create_call_health_improvement', { assistantId: ASSISTANT, issueIds: [ISSUE] });
      expect(errorOf(result).recovery).toEqual(expect.stringContaining(`list_call_health_improvements with assistantId ${ASSISTANT}`));
      expect(errorOf(result).recovery).toEqual(expect.stringContaining('get_call_health_improvement_limits'));
    });

    test('another version explains a 409 from parentVersion', async () => {
      respond = () => json({}, 409);
      const { result } = await call('create_call_health_improvement_version', { id: IMPROVEMENT, parentVersion: 'v1' });
      expect(errorOf(result).recovery).toEqual(expect.stringContaining('without parentVersion'));
    });

    test('another version needs nothing but the improvement', async () => {
      respond = () => json(version('v2', { state: 'drafting' }));
      await call('create_call_health_improvement_version', { id: IMPROVEMENT });
      expect(requests[0].body).toEqual({});
    });

    test.each(['delete_call_health_configuration_lock', 'delete_call_health_writing_advice'])('%s explains a 409 as still attached', async (tool) => {
      respond = () => json({}, 409);
      const { result } = await call(tool, { id: LOCK });
      expect(errorOf(result).recovery).toEqual(expect.stringContaining('detach_call_health_constraint'));
    });
  });

  describe('arguments are refused before any request', () => {
    test.each<[string, Record<string, unknown>, string]>([
      ['create_call_health_improvement', { issueIds: [ISSUE] }, 'assistantId'],
      ['create_call_health_improvement', { assistantId: ASSISTANT, issueIds: [ISSUE, ISSUE] }, 'issueIds'],
      ['create_call_health_improvement', { assistantId: ASSISTANT, issueIds: [] }, 'issueIds'],
      ['list_call_health_improvements', {}, 'assistantId'],
      ['get_call_health_improvement', { id: IMPROVEMENT, version: '2' }, 'version'],
      ['get_call_health_improvement_limits', { assistantId: ASSISTANT }, 'assistantId'],
      ['create_call_health_improvement_version', { id: IMPROVEMENT, changeRequestReason: 'bored' }, 'changeRequestReason'],
      ['create_call_health_improvement_version', { id: IMPROVEMENT, assistantId: ASSISTANT }, 'assistantId'],
      ['report_call_health_improvement_steps', { id: IMPROVEMENT, steps }, 'version'],
      ['report_call_health_improvement_steps', { id: IMPROVEMENT, version: 'v1', steps: [{ id: STEP }] }, 'steps[0]'],
      ['report_call_health_improvement_steps', { id: IMPROVEMENT, version: 'v1', steps: [{ id: STEP, appliedToolVersionId: VERSION_ID, revertedToolVersionId: VERSION_ID }] }, 'steps[0]'],
      ['report_call_health_improvement_steps', { id: IMPROVEMENT, version: 'v1', steps: [{ id: STEP, appliedExternallyAt: createdAt }, { id: STEP, revertedExternallyAt: createdAt }] }, 'steps'],
      ['create_call_health_configuration_lock', { lockedLever: 'model', lockedToolId: LOCK, lockOperator: 'unchanged' }, 'lockedLever'],
      ['create_call_health_configuration_lock', { lockOperator: 'unchanged' }, 'lockedLever'],
      ['create_call_health_configuration_lock', { lockedLever: 'tone', lockOperator: 'unchanged' }, 'lockedLever'],
      ['create_call_health_configuration_lock', { lockedToolId: LOCK, lockOperator: 'equals', lockValue: 'x' }, 'lockOperator'],
      ['create_call_health_configuration_lock', { lockedLever: 'inline_tools', lockOperator: 'contains_text', lockValue: 'x' }, 'lockOperator'],
      ['create_call_health_configuration_lock', { lockedLever: 'voice', lockOperator: 'unchanged', lockValue: 'x' }, 'lockValue'],
      ['create_call_health_configuration_lock', { lockedLever: 'voice', lockOperator: 'equals' }, 'lockValue'],
      ['create_call_health_configuration_lock', { lockedLever: 'voice', lockOperator: 'one_of', lockValue: 'x' }, 'lockValue'],
      ['create_call_health_configuration_lock', { lockedLever: 'voice', lockOperator: 'equals', lockValue: ['x'] }, 'lockValue'],
      ['delete_call_health_configuration_lock', {}, 'id'],
      ['create_call_health_writing_advice', { adviceText: '' }, 'adviceText'],
      ['attach_call_health_constraint', { assistantId: ASSISTANT, configurationLockId: LOCK, writingAdviceId: ADVICE }, 'configurationLockId'],
      ['attach_call_health_constraint', { assistantId: ASSISTANT }, 'configurationLockId'],
      ['attach_call_health_constraint', { assistantId: ASSISTANT, lockId: LOCK }, 'lockId'],
      ['detach_call_health_constraint', { id: 'not-a-uuid' }, 'id'],
    ])('%s %j names %s', async (tool, args, field) => {
      const { result, text } = await call(tool, args);
      expect(result.isError).toBe(true);
      expect(text).toContain(`- ${field}:`);
      expect(requests).toHaveLength(0);
    });
  });

  test('each usage page names the tools it explains', () => {
    const page = (tool: string) => readFileSync(new URL(`../../docs/tools/${tool}/usage.md`, import.meta.url), 'utf8');
    const improvements = page('create_call_health_improvement');
    for (const tool of ['create_call_health_improvement', 'list_call_health_improvements', 'get_call_health_improvement',
      'create_call_health_improvement_version', 'report_call_health_improvement_steps', 'get_call_health_improvement_limits']) {
      expect(improvements).toContain(`\`${tool}\``);
    }
    const constraints = page('create_call_health_configuration_lock');
    for (const tool of routes.map(row => row.tool).filter(tool => /lock|advice|constraint/.test(tool))) {
      expect(constraints).toContain(`\`${tool}\``);
    }
  });
});
