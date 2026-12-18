import { afterAll, beforeAll, beforeEach, describe, expect, test } from '@jest/globals';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { VapiClient } from '@vapi-ai/server-sdk';
import { CALL_HEALTH_IMPROVEMENTS_DOCS_URL } from '../tools/call-health-improvement-common.js';
import { registerAllTools } from '../tools/index.js';

const ASSISTANT = '00000000-0000-4000-8000-0000000000a1';
const ISSUE = '00000000-0000-4000-8000-0000000000c1';
const ISSUE_2 = '00000000-0000-4000-8000-0000000000c2';
const IMPROVEMENT = '00000000-0000-4000-8000-0000000000f1';
const STEP = '00000000-0000-4000-8000-0000000000f2';
const LOCK = '00000000-0000-4000-8000-0000000000f3';
const ADVICE = '00000000-0000-4000-8000-0000000000f4';
const ATTACHMENT = '00000000-0000-4000-8000-0000000000f5';
const VERSION_ID = '00000000-0000-4000-8000-0000000000f6';
const actor = { type: 'api_key', id: null, email: null };
const createdAt = '2026-12-18T10:00:00.000Z';

type Recorded = { method: string; path: string; query: Record<string, string[]>; body?: unknown };
type Route = (request: Recorded) => Response | Error;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

// A version as the API returns it: every key present. The three fields whose
// names the credential redaction would mask are filled in.
const version = (label: string, extra: object = {}) => ({
  id: VERSION_ID, improvementId: IMPROVEMENT, version: label, parentVersion: null, state: 'to_do', draftingStage: null,
  draftingFailureReason: null, issueIds: [ISSUE], mayAlsoFixIssueIds: [], changeRequestReason: null, requestText: null,
  constraintAttachmentIds: [], baseAssistantVersionId: VERSION_ID, baseToolVersionIds: [], title: 'Confirm the time',
  rootCause: 'The prompt never asks.', proposedFix: 'Ask before ending.', possibleRisk: 'Longer calls.',
  stepCounts: { total: 1, done: 0, reverted: 0 }, steps: [{ id: STEP, stepNumber: 1 }],
  questionsForAuthor: [{ questionText: 'Which hours?', whyTheAnswerMatters: 'Sets the rule.', issueIds: [ISSUE] }],
  issues: null,
  evidence: [{ citedByStatement: 'root_cause', stance: 'supports', issueIds: [ISSUE], call: null, benchmarkKey: 'b-1', knowledgeEntryKey: null }],
  candidateAssistantConfiguration: null, draftErasedAt: null, result: null, actor, createdAt, ...extra,
});
const improvement = (...versions: object[]) => ({ id: IMPROVEMENT, assistantId: ASSISTANT, actor, createdAt, versions });
const lock = { id: LOCK, lockedLever: 'model', lockedToolId: null, lockOperator: 'equals', lockValue: 'gpt-4o', attachedToAssistantIds: [], actor, createdAt };
const advice = { id: ADVICE, adviceText: 'Never promise a callback time.', attachedToAssistantIds: [], actor, createdAt };
const attachment = { id: ATTACHMENT, assistantId: ASSISTANT, configurationLockId: LOCK, writingAdviceId: null,
  configurationLock: lock, writingAdvice: null, detachedAt: null, actor, createdAt };

// The renamed fields, as the tools return them.
const versionOut = (label: string, extra: object = {}) => {
  const { questionsForAuthor, evidence, ...rest } = version(label, extra);
  return {
    ...rest,
    questions: questionsForAuthor,
    evidence: evidence.map(({ benchmarkKey, knowledgeEntryKey, ...citation }) =>
      ({ ...citation, benchmark: benchmarkKey, knowledgeEntry: knowledgeEntryKey })),
  };
};

// One valid call per tool, for the checks every tool shares.
const everyTool: Array<[string, Record<string, unknown>]> = [
  ['request_call_health_improvement', { assistantId: ASSISTANT, issueIds: [ISSUE] }],
  ['list_call_health_improvements', { assistantId: ASSISTANT }],
  ['get_call_health_improvement', { id: IMPROVEMENT, version: 'v1' }],
  ['request_call_health_improvement_version', { id: IMPROVEMENT }],
  ['report_call_health_improvement_steps', { id: IMPROVEMENT, version: 'v1', steps: [{ id: STEP, appliedExternallyAt: createdAt }] }],
  ['get_call_health_improvement_limits', {}],
  ['create_call_health_configuration_lock', { lockedLever: 'voice', lockOperator: 'unchanged' }],
  ['list_call_health_configuration_locks', {}],
  ['get_call_health_configuration_lock', { id: LOCK }],
  ['delete_call_health_configuration_lock', { id: LOCK }],
  ['create_call_health_writing_advice', { adviceText: 'Be brief.' }],
  ['list_call_health_writing_advice', {}],
  ['get_call_health_writing_advice', { id: ADVICE }],
  ['delete_call_health_writing_advice', { id: ADVICE }],
  ['attach_call_health_constraint', { assistantId: ASSISTANT, configurationLockId: LOCK }],
  ['list_call_health_constraint_attachments', {}],
  ['get_call_health_constraint_attachment', { id: ATTACHMENT }],
  ['detach_call_health_constraint', { id: ATTACHMENT }],
];

describe('call health improvement tool execution', () => {
  let client: Client;
  let server: McpServer;
  let requests: Recorded[];
  let routes: Record<string, Route>;
  let fallback: Route | undefined;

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
      const route = routes[`${request.method} ${request.path}`] ?? fallback;
      if (!route) return json({ message: `unexpected ${request.method} ${request.path}` }, 500);
      const response = route(request);
      if (response instanceof Error) throw response;
      return response;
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
    routes = {};
    fallback = undefined;
  });

  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args });
    const text = (result.content as Array<{ type: string; text: string }>)[0].text;
    return { result, text, data: result.isError ? undefined : JSON.parse(text) };
  };
  const errorOf = (result: unknown) =>
    ((result as { structuredContent?: unknown }).structuredContent as { error: Record<string, unknown> }).error;

  describe('access, the same words from every tool', () => {
    test.each(everyTool)('%s explains a 403 as the private beta and links the access form', async (name, args) => {
      fallback = () => json({ statusCode: 403, message: 'Call Health improvements are not enabled for your organization.' }, 403);
      const { result } = await call(name, args);
      expect(errorOf(result)).toEqual(expect.objectContaining({
        status: 403, outcome: 'failed', recovery: expect.stringContaining(CALL_HEALTH_IMPROVEMENTS_DOCS_URL),
      }));
      expect(errorOf(result).recovery).toContain('private beta');
    });

    test.each(everyTool)('%s explains a 404 as not using Call Health, or not found', async (name, args) => {
      fallback = () => json({}, 404);
      const { result } = await call(name, args);
      expect(errorOf(result)).toEqual(expect.objectContaining({ status: 404, recovery: expect.stringContaining('does not use Call Health') }));
    });

    test('a read explains a 503 as the enrollment check failing', async () => {
      fallback = () => json({}, 503);
      const { result } = await call('list_call_health_configuration_locks', {});
      expect(errorOf(result)).toEqual(expect.objectContaining({
        status: 503, recovery: expect.stringContaining('could not be read'),
      }));
    });

    test('the docs link is the improvements page', () => {
      expect(CALL_HEALTH_IMPROVEMENTS_DOCS_URL).toBe('https://docs.vapi.ai/observability/call-health-improvements');
    });
  });

  test.each(everyTool.filter(([name]) => !/^(list|get)_/.test(name)))('%s sends its write once', async (name, args) => {
    fallback = () => json({}, 503);
    const { result } = await call(name, args);
    expect(requests).toHaveLength(1);
    expect(errorOf(result)).toEqual(expect.objectContaining({ outcome: 'uncertain' }));
  });

  describe('improvements', () => {
    test('request_call_health_improvement posts the body as given', async () => {
      routes['POST /call-health/improvement'] = () => json(improvement(version('v1', { state: 'drafting', steps: [] })), 201);
      const { data } = await call('request_call_health_improvement', { assistantId: ASSISTANT, issueIds: [ISSUE, ISSUE_2], requestText: 'Keep the greeting.' });
      expect(requests[0].body).toEqual({ assistantId: ASSISTANT, issueIds: [ISSUE, ISSUE_2], requestText: 'Keep the greeting.' });
      expect(data).toEqual(improvement(versionOut('v1', { state: 'drafting', steps: [] })));
    });

    test('request_call_health_improvement refuses a repeated issue before any request', async () => {
      const { result, text } = await call('request_call_health_improvement', { assistantId: ASSISTANT, issueIds: [ISSUE, ISSUE] });
      expect(result.isError).toBe(true);
      expect(text).toContain('- issueIds:');
      expect(requests).toHaveLength(0);
    });

    test('a lost ask points at the list before asking again, and a 429 at the limits', async () => {
      routes['POST /call-health/improvement'] = () => json({}, 503);
      const { result } = await call('request_call_health_improvement', { assistantId: ASSISTANT, issueIds: [ISSUE] });
      expect(errorOf(result).recovery).toEqual(expect.stringContaining(`list_call_health_improvements with assistantId ${ASSISTANT}`));
      expect(errorOf(result).recovery).toEqual(expect.stringContaining('get_call_health_improvement_limits'));
    });

    test('list_call_health_improvements renames the fields redaction would mask', async () => {
      routes[`GET /call-health/assistant/${ASSISTANT}/improvement`] = () => json({ results: [improvement(version('v1'))] });
      const { data, text } = await call('list_call_health_improvements', { assistantId: ASSISTANT });
      expect(data).toEqual({ results: [improvement(versionOut('v1'))] });
      expect(text).not.toContain('[REDACTED]');
    });

    test('get_call_health_improvement without a version reads the improvement and its newest version in full', async () => {
      routes[`GET /call-health/improvement/${IMPROVEMENT}`] = () => json(improvement(version('v1'), version('v2')));
      routes[`GET /call-health/improvement/${IMPROVEMENT}/versions/v2`] = () => json(version('v2', { issues: [] }));
      const { data } = await call('get_call_health_improvement', { id: IMPROVEMENT });
      expect(requests.map(request => request.path)).toEqual([
        `/call-health/improvement/${IMPROVEMENT}`, `/call-health/improvement/${IMPROVEMENT}/versions/v2`,
      ]);
      expect(data).toEqual({ improvement: improvement(versionOut('v1'), versionOut('v2')), version: versionOut('v2', { issues: [] }) });
    });

    test('get_call_health_improvement with a version reads that version alone', async () => {
      routes[`GET /call-health/improvement/${IMPROVEMENT}/versions/v1`] = () => json(version('v1'));
      const { data } = await call('get_call_health_improvement', { id: IMPROVEMENT, version: 'v1' });
      expect(requests).toHaveLength(1);
      expect(data).toEqual({ version: versionOut('v1') });
    });

    test('request_call_health_improvement_version posts the ask to the improvement', async () => {
      routes[`POST /call-health/improvement/${IMPROVEMENT}/versions`] = () => json(version('v2', { state: 'drafting' }), 201);
      const args = { changeRequestReason: 'smaller_change', requestText: 'Only the prompt.', parentVersion: 'v1', issueIds: [ISSUE] };
      const { data } = await call('request_call_health_improvement_version', { id: IMPROVEMENT, ...args });
      expect(requests[0].body).toEqual(args);
      expect(data).toEqual(versionOut('v2', { state: 'drafting' }));
    });

    test('request_call_health_improvement_version explains a 409', async () => {
      routes[`POST /call-health/improvement/${IMPROVEMENT}/versions`] = () => json({}, 409);
      const { result } = await call('request_call_health_improvement_version', { id: IMPROVEMENT, parentVersion: 'v1' });
      expect(errorOf(result).recovery).toEqual(expect.stringContaining('without parentVersion'));
    });

    test('report_call_health_improvement_steps patches the version with the steps', async () => {
      routes[`PATCH /call-health/improvement/${IMPROVEMENT}/versions/v1`] = () => json(version('v1', { state: 'done' }));
      const steps = [{ id: STEP, appliedAssistantVersionId: VERSION_ID }];
      const { data } = await call('report_call_health_improvement_steps', { id: IMPROVEMENT, version: 'v1', steps });
      expect(requests[0].body).toEqual({ steps });
      expect(data).toEqual(versionOut('v1', { state: 'done' }));
    });

    test.each([
      [[{ id: STEP }], 'steps[0]'],
      [[{ id: STEP, appliedToolVersionId: VERSION_ID, revertedToolVersionId: VERSION_ID }], 'steps[0]'],
      [[{ id: STEP, appliedExternallyAt: createdAt }, { id: STEP, revertedExternallyAt: createdAt }], 'steps'],
    ])('report_call_health_improvement_steps refuses %j before any request', async (steps, field) => {
      const { result, text } = await call('report_call_health_improvement_steps', { id: IMPROVEMENT, version: 'v1', steps });
      expect(result.isError).toBe(true);
      expect(text).toContain(`- ${field}`);
      expect(requests).toHaveLength(0);
    });

    test('get_call_health_improvement_limits reads the limit route', async () => {
      const limits = { draftingAtOnce: { limit: 2, used: 0 }, askedInLast24Hours: { limit: 60, used: 3, nextSlotAt: null } };
      routes['GET /call-health/improvement/limit'] = () => json(limits);
      const { data } = await call('get_call_health_improvement_limits', {});
      expect(data).toEqual(limits);
    });
  });

  describe('constraints', () => {
    test('create_call_health_configuration_lock posts the lock', async () => {
      routes['POST /call-health/configuration-lock'] = () => json(lock, 201);
      const { data } = await call('create_call_health_configuration_lock', { lockedLever: 'model', lockOperator: 'equals', lockValue: 'gpt-4o' });
      expect(requests[0].body).toEqual({ lockedLever: 'model', lockOperator: 'equals', lockValue: 'gpt-4o' });
      expect(data).toEqual(lock);
    });

    test.each([
      [{ lockedLever: 'model', lockedToolId: LOCK, lockOperator: 'unchanged' }, 'lockedLever'],
      [{ lockOperator: 'unchanged' }, 'lockedLever'],
      [{ lockedToolId: LOCK, lockOperator: 'equals', lockValue: 'x' }, 'lockOperator'],
      [{ lockedLever: 'inline_tools', lockOperator: 'contains_text', lockValue: 'x' }, 'lockOperator'],
      [{ lockedLever: 'voice', lockOperator: 'unchanged', lockValue: 'x' }, 'lockValue'],
      [{ lockedLever: 'voice', lockOperator: 'equals' }, 'lockValue'],
      [{ lockedLever: 'voice', lockOperator: 'one_of', lockValue: 'x' }, 'lockValue'],
      [{ lockedLever: 'voice', lockOperator: 'equals', lockValue: ['x'] }, 'lockValue'],
    ])('create_call_health_configuration_lock refuses %j before any request', async (args, field) => {
      const { result, text } = await call('create_call_health_configuration_lock', args);
      expect(result.isError).toBe(true);
      expect(text).toContain(`- ${field}:`);
      expect(requests).toHaveLength(0);
    });

    test('the lists and reads go to their routes', async () => {
      routes['GET /call-health/configuration-lock'] = () => json({ results: [lock] });
      routes[`GET /call-health/configuration-lock/${LOCK}`] = () => json(lock);
      routes['GET /call-health/writing-advice'] = () => json({ results: [advice] });
      routes[`GET /call-health/writing-advice/${ADVICE}`] = () => json(advice);
      routes[`GET /call-health/constraint-attachment/${ATTACHMENT}`] = () => json(attachment);
      expect((await call('list_call_health_configuration_locks', {})).data).toEqual({ results: [lock] });
      expect((await call('get_call_health_configuration_lock', { id: LOCK })).data).toEqual(lock);
      expect((await call('list_call_health_writing_advice', {})).data).toEqual({ results: [advice] });
      expect((await call('get_call_health_writing_advice', { id: ADVICE })).data).toEqual(advice);
      expect((await call('get_call_health_constraint_attachment', { id: ATTACHMENT })).data).toEqual(attachment);
    });

    test('create_call_health_writing_advice posts the words as given', async () => {
      routes['POST /call-health/writing-advice'] = () => json(advice, 201);
      await call('create_call_health_writing_advice', { adviceText: 'Never promise a callback time.' });
      expect(requests[0].body).toEqual({ adviceText: 'Never promise a callback time.' });
    });

    test('attach_call_health_constraint takes exactly one constraint', async () => {
      routes['POST /call-health/constraint-attachment'] = () => json(attachment, 201);
      const both = await call('attach_call_health_constraint', { assistantId: ASSISTANT, configurationLockId: LOCK, writingAdviceId: ADVICE });
      expect(both.text).toContain('- configurationLockId:');
      expect(requests).toHaveLength(0);
      const { data } = await call('attach_call_health_constraint', { assistantId: ASSISTANT, configurationLockId: LOCK });
      expect(requests[0].body).toEqual({ assistantId: ASSISTANT, configurationLockId: LOCK });
      expect(data).toEqual(attachment);
    });

    test('list_call_health_constraint_attachments narrows by query', async () => {
      routes['GET /call-health/constraint-attachment'] = () => json({ results: [attachment] });
      const { data } = await call('list_call_health_constraint_attachments', { assistantId: ASSISTANT });
      expect(requests[0].query).toEqual({ assistantId: [ASSISTANT] });
      expect(data).toEqual({ results: [attachment] });
    });

    test.each([
      ['delete_call_health_configuration_lock', `/call-health/configuration-lock/${LOCK}`, LOCK],
      ['delete_call_health_writing_advice', `/call-health/writing-advice/${ADVICE}`, ADVICE],
    ])('%s sends a DELETE and explains a 409 as still attached', async (name, path, id) => {
      routes[`DELETE ${path}`] = () => json({ id, deleted: true });
      expect((await call(name, { id })).data).toEqual({ id, deleted: true });
      expect(requests[0]).toEqual(expect.objectContaining({ method: 'DELETE', path, body: undefined }));
      routes[`DELETE ${path}`] = () => json({}, 409);
      const { result } = await call(name, { id });
      expect(errorOf(result).recovery).toEqual(expect.stringContaining('detach_call_health_constraint'));
    });

    test('detach_call_health_constraint sends a DELETE to the attachment', async () => {
      routes[`DELETE /call-health/constraint-attachment/${ATTACHMENT}`] = () => json({ ...attachment, detachedAt: createdAt });
      const { data } = await call('detach_call_health_constraint', { id: ATTACHMENT });
      expect(data.detachedAt).toBe(createdAt);
    });
  });
});
