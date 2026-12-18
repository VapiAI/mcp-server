import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from '@jest/globals';
import { Ajv } from 'ajv';
import addFormats from 'ajv-formats';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { VapiClient } from '@vapi-ai/server-sdk';
import { CALL_HEALTH_IMPROVEMENTS_DOCS_URL } from '../tools/call-health-improvement-common.js';
import { registerAllTools } from '../tools/index.js';

const READ = 'read_call_health_improvements';
const WRITE = 'write_call_health_improvements';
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

const steps = [{ id: STEP, appliedAssistantVersionId: VERSION_ID }];
const lockBody = { lockedLever: 'model', lockOperator: 'equals', lockValue: 'gpt-4o' };

// Every mounted route of CallHealthImprovementController and
// CallHealthConstraintController (VapiAI/vapi main at 0eaf84e3dd), with the
// one call that reaches it. `sends` is the request the call must make.
type Row = { route: string; tool: string; args: Record<string, unknown>; sends: string; body?: unknown; query?: object; answer: unknown; returns?: unknown };
const routes: Row[] = [
  { route: 'GET assistant/:id/improvement', tool: READ, args: { resource: 'improvements', assistantId: ASSISTANT },
    sends: `GET /call-health/assistant/${ASSISTANT}/improvement`, answer: { results: [improvement(version('v1'))] }, returns: { results: [improvement(versionOut('v1'))] } },
  { route: 'GET improvement/:id', tool: READ, args: { resource: 'improvements', id: IMPROVEMENT },
    sends: `GET /call-health/improvement/${IMPROVEMENT}`, answer: improvement(version('v1'), version('v2')), returns: improvement(versionOut('v1'), versionOut('v2')) },
  { route: 'GET improvement/:id/versions/:version', tool: READ, args: { resource: 'improvements', id: IMPROVEMENT, version: 'v2' },
    sends: `GET /call-health/improvement/${IMPROVEMENT}/versions/v2`, answer: version('v2'), returns: versionOut('v2') },
  { route: 'GET improvement/limit', tool: READ, args: { resource: 'limits' },
    sends: 'GET /call-health/improvement/limit', answer: { draftingAtOnce: { limit: 2, used: 0 }, askedInLast24Hours: { limit: 60, used: 3, nextSlotAt: null } } },
  { route: 'GET configuration-lock', tool: READ, args: { resource: 'configuration_locks' }, sends: 'GET /call-health/configuration-lock', answer: { results: [lock] } },
  { route: 'GET configuration-lock/:id', tool: READ, args: { resource: 'configuration_locks', id: LOCK }, sends: `GET /call-health/configuration-lock/${LOCK}`, answer: lock },
  { route: 'GET writing-advice', tool: READ, args: { resource: 'writing_advice' }, sends: 'GET /call-health/writing-advice', answer: { results: [advice] } },
  { route: 'GET writing-advice/:id', tool: READ, args: { resource: 'writing_advice', id: ADVICE }, sends: `GET /call-health/writing-advice/${ADVICE}`, answer: advice },
  { route: 'GET constraint-attachment', tool: READ, args: { resource: 'constraint_attachments', assistantId: ASSISTANT, configurationLockId: LOCK },
    sends: 'GET /call-health/constraint-attachment', query: { assistantId: [ASSISTANT], configurationLockId: [LOCK] }, answer: { results: [attachment] } },
  { route: 'GET constraint-attachment/:id', tool: READ, args: { resource: 'constraint_attachments', id: ATTACHMENT }, sends: `GET /call-health/constraint-attachment/${ATTACHMENT}`, answer: attachment },
  { route: 'POST improvement', tool: WRITE, args: { operation: 'request_improvement', body: { assistantId: ASSISTANT, issueIds: [ISSUE], requestText: 'Keep the greeting.' } },
    sends: 'POST /call-health/improvement', body: { assistantId: ASSISTANT, issueIds: [ISSUE], requestText: 'Keep the greeting.' },
    answer: improvement(version('v1', { state: 'drafting' })), returns: improvement(versionOut('v1', { state: 'drafting' })) },
  { route: 'POST improvement/:id/versions', tool: WRITE, args: { operation: 'request_improvement', id: IMPROVEMENT, body: { changeRequestReason: 'smaller_change', parentVersion: 'v1' } },
    sends: `POST /call-health/improvement/${IMPROVEMENT}/versions`, body: { changeRequestReason: 'smaller_change', parentVersion: 'v1' },
    answer: version('v2', { state: 'drafting' }), returns: versionOut('v2', { state: 'drafting' }) },
  { route: 'PATCH improvement/:id/versions/:version', tool: WRITE, args: { operation: 'report_steps', id: IMPROVEMENT, version: 'v1', body: { steps } },
    sends: `PATCH /call-health/improvement/${IMPROVEMENT}/versions/v1`, body: { steps }, answer: version('v1', { state: 'done' }), returns: versionOut('v1', { state: 'done' }) },
  { route: 'POST configuration-lock', tool: WRITE, args: { operation: 'create_configuration_lock', body: lockBody }, sends: 'POST /call-health/configuration-lock', body: lockBody, answer: lock },
  { route: 'DELETE configuration-lock/:id', tool: WRITE, args: { operation: 'delete_configuration_lock', id: LOCK }, sends: `DELETE /call-health/configuration-lock/${LOCK}`, answer: { id: LOCK, deleted: true } },
  { route: 'POST writing-advice', tool: WRITE, args: { operation: 'create_writing_advice', body: { adviceText: advice.adviceText } },
    sends: 'POST /call-health/writing-advice', body: { adviceText: advice.adviceText }, answer: advice },
  { route: 'DELETE writing-advice/:id', tool: WRITE, args: { operation: 'delete_writing_advice', id: ADVICE }, sends: `DELETE /call-health/writing-advice/${ADVICE}`, answer: { id: ADVICE, deleted: true } },
  { route: 'POST constraint-attachment', tool: WRITE, args: { operation: 'attach_constraint', body: { assistantId: ASSISTANT, configurationLockId: LOCK } },
    sends: 'POST /call-health/constraint-attachment', body: { assistantId: ASSISTANT, configurationLockId: LOCK }, answer: attachment },
  { route: 'DELETE constraint-attachment/:id', tool: WRITE, args: { operation: 'detach_constraint', id: ATTACHMENT },
    sends: `DELETE /call-health/constraint-attachment/${ATTACHMENT}`, answer: { ...attachment, detachedAt: createdAt } },
];
const writes = routes.filter(row => row.tool === WRITE);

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
    test('the table names 19 different routes', () => {
      expect(new Set(routes.map(row => row.route)).size).toBe(19);
      expect(routes).toHaveLength(19);
    });

    test.each(routes)('$route', async (row) => {
      respond = () => json(row.answer);
      const { text, data } = await call(row.tool, row.args);
      expect(requests).toHaveLength(1);
      expect(`${requests[0].method} ${requests[0].path}`).toBe(row.sends);
      expect(requests[0].body).toEqual(row.body);
      expect(requests[0].query).toEqual(row.query ?? {});
      expect(data).toEqual(row.returns ?? row.answer);
      expect(text).not.toContain('[REDACTED]');
    });
  });

  describe('access, the same words on every route', () => {
    test.each(routes)('$route explains a 403 as the private beta and links the access form', async (row) => {
      respond = () => json({ statusCode: 403, message: 'Call Health improvements are not enabled for your organization.' }, 403);
      const { result } = await call(row.tool, row.args);
      expect(errorOf(result)).toEqual(expect.objectContaining({
        status: 403, outcome: 'failed', recovery: expect.stringContaining(CALL_HEALTH_IMPROVEMENTS_DOCS_URL),
      }));
      expect(errorOf(result).recovery).toContain('private beta');
    });

    test.each(routes)('$route explains a 404 as not using Call Health, or not found', async (row) => {
      respond = () => json({}, 404);
      const { result } = await call(row.tool, row.args);
      expect(errorOf(result)).toEqual(expect.objectContaining({ status: 404, recovery: expect.stringContaining('does not use Call Health') }));
    });

    test('a read explains a 503 as the enrollment check failing', async () => {
      respond = () => json({}, 503);
      const { result } = await call(READ, { resource: 'configuration_locks' });
      expect(errorOf(result)).toEqual(expect.objectContaining({ status: 503, recovery: expect.stringContaining('could not be read') }));
    });

    test('the docs link is the improvements page', () => {
      expect(CALL_HEALTH_IMPROVEMENTS_DOCS_URL).toBe('https://docs.vapi.ai/observability/call-health-improvements');
    });
  });

  describe('writes', () => {
    test.each(writes)('$route is sent once', async (row) => {
      respond = () => json({}, 503);
      const { result } = await call(row.tool, row.args);
      expect(requests).toHaveLength(1);
      expect(errorOf(result)).toEqual(expect.objectContaining({ outcome: 'uncertain' }));
    });

    test('a lost request points at the list before asking again, and at the limits', async () => {
      respond = () => json({}, 503);
      const { result } = await call(WRITE, { operation: 'request_improvement', body: { assistantId: ASSISTANT, issueIds: [ISSUE] } });
      expect(errorOf(result).recovery).toEqual(expect.stringContaining(`assistantId ${ASSISTANT}`));
      expect(errorOf(result).recovery).toEqual(expect.stringContaining('resource limits'));
    });

    test('another version explains a 409 from parentVersion', async () => {
      respond = () => json({}, 409);
      const { result } = await call(WRITE, { operation: 'request_improvement', id: IMPROVEMENT, body: { parentVersion: 'v1' } });
      expect(errorOf(result).recovery).toEqual(expect.stringContaining('without parentVersion'));
    });

    test('another version needs no body', async () => {
      respond = () => json(version('v2', { state: 'drafting' }));
      await call(WRITE, { operation: 'request_improvement', id: IMPROVEMENT });
      expect(requests[0].body).toEqual({});
    });

    test.each(['delete_configuration_lock', 'delete_writing_advice'])('%s explains a 409 as still attached', async (operation) => {
      respond = () => json({}, 409);
      const { result } = await call(WRITE, { operation, id: LOCK });
      expect(errorOf(result).recovery).toEqual(expect.stringContaining('detach_constraint'));
    });
  });

  describe('arguments are refused before any request', () => {
    test.each<[string, Record<string, unknown>, string]>([
      [READ, { resource: 'improvements' }, 'assistantId'],
      [READ, { resource: 'improvements', id: IMPROVEMENT, assistantId: ASSISTANT }, 'assistantId'],
      [READ, { resource: 'improvements', assistantId: ASSISTANT, version: 'v1' }, 'version'],
      [READ, { resource: 'limits', id: LOCK }, 'id'],
      [READ, { resource: 'guide', id: LOCK }, 'id'],
      [READ, { resource: 'configuration_locks', assistantId: ASSISTANT }, 'assistantId'],
      [READ, { resource: 'constraint_attachments', id: ATTACHMENT, assistantId: ASSISTANT }, 'assistantId'],
      [WRITE, { operation: 'report_steps', version: 'v1', body: { steps } }, 'id'],
      [WRITE, { operation: 'report_steps', id: IMPROVEMENT, body: { steps } }, 'version'],
      [WRITE, { operation: 'report_steps', id: IMPROVEMENT, version: 'v1' }, 'body'],
      [WRITE, { operation: 'delete_configuration_lock' }, 'id'],
      [WRITE, { operation: 'delete_configuration_lock', id: LOCK, body: {} }, 'body'],
      [WRITE, { operation: 'create_writing_advice' }, 'body'],
      [WRITE, { operation: 'create_writing_advice', id: ADVICE, body: { adviceText: 'Be brief.' } }, 'id'],
      [WRITE, { operation: 'request_improvement', version: 'v1', body: { assistantId: ASSISTANT, issueIds: [ISSUE] } }, 'version'],
      [WRITE, { operation: 'create_writing_advice', body: '{"adviceText":"Be brief."}' }, 'body'],
      [WRITE, { operation: 'request_improvement', body: { issueIds: [ISSUE] } }, 'body.assistantId'],
      [WRITE, { operation: 'request_improvement', body: { assistantId: ASSISTANT, issueIds: [ISSUE, ISSUE] } }, 'body.issueIds'],
      [WRITE, { operation: 'request_improvement', id: IMPROVEMENT, body: { assistantId: ASSISTANT } }, 'body.assistantId'],
      [WRITE, { operation: 'request_improvement', id: IMPROVEMENT, body: { changeRequestReason: 'bored' } }, 'body.changeRequestReason'],
      [WRITE, { operation: 'report_steps', id: IMPROVEMENT, version: 'v1', body: { steps: [{ id: STEP }] } }, 'body.steps[0]'],
      [WRITE, { operation: 'report_steps', id: IMPROVEMENT, version: 'v1', body: { steps: [{ id: STEP, appliedToolVersionId: VERSION_ID, revertedToolVersionId: VERSION_ID }] } }, 'body.steps[0]'],
      [WRITE, { operation: 'report_steps', id: IMPROVEMENT, version: 'v1', body: { steps: [{ id: STEP, appliedExternallyAt: createdAt }, { id: STEP, revertedExternallyAt: createdAt }] } }, 'body.steps'],
      [WRITE, { operation: 'create_configuration_lock', body: { lockedLever: 'model', lockedToolId: LOCK, lockOperator: 'unchanged' } }, 'body.lockedLever'],
      [WRITE, { operation: 'create_configuration_lock', body: { lockOperator: 'unchanged' } }, 'body.lockedLever'],
      [WRITE, { operation: 'create_configuration_lock', body: { lockedLever: 'tone', lockOperator: 'unchanged' } }, 'body.lockedLever'],
      [WRITE, { operation: 'create_configuration_lock', body: { lockedToolId: LOCK, lockOperator: 'equals', lockValue: 'x' } }, 'body.lockOperator'],
      [WRITE, { operation: 'create_configuration_lock', body: { lockedLever: 'inline_tools', lockOperator: 'contains_text', lockValue: 'x' } }, 'body.lockOperator'],
      [WRITE, { operation: 'create_configuration_lock', body: { lockedLever: 'voice', lockOperator: 'unchanged', lockValue: 'x' } }, 'body.lockValue'],
      [WRITE, { operation: 'create_configuration_lock', body: { lockedLever: 'voice', lockOperator: 'equals' } }, 'body.lockValue'],
      [WRITE, { operation: 'create_configuration_lock', body: { lockedLever: 'voice', lockOperator: 'one_of', lockValue: 'x' } }, 'body.lockValue'],
      [WRITE, { operation: 'create_configuration_lock', body: { lockedLever: 'voice', lockOperator: 'equals', lockValue: ['x'] } }, 'body.lockValue'],
      [WRITE, { operation: 'attach_constraint', body: { assistantId: ASSISTANT, configurationLockId: LOCK, writingAdviceId: ADVICE } }, 'body.configurationLockId'],
      [WRITE, { operation: 'attach_constraint', body: { assistantId: ASSISTANT, lockId: LOCK } }, 'body.lockId'],
    ])('%s %j names %s', async (tool, args, field) => {
      const { result, text } = await call(tool, args);
      expect(result.isError).toBe(true);
      expect(text).toContain(`- ${field}:`);
      expect(requests).toHaveLength(0);
    });
  });

  describe('the guide', () => {
    type Guide = {
      concepts: Record<string, string>; workflow: string[];
      read: Array<{ resource: string }>;
      write: Array<{ operation: string; id: string; body: object | null }>;
    };
    const readGuide = async () => (await call(READ, { resource: 'guide' })) as { text: string; data: Guide };
    const enumOf = async (tool: string, field: string) => {
      const { tools } = await client.listTools();
      const schema = tools.find(candidate => candidate.name === tool)!.inputSchema as { properties: Record<string, { enum: string[] }> };
      return schema.properties[field].enum;
    };

    test('is served without calling Vapi, unredacted, and stays small', async () => {
      const { text, data } = await readGuide();
      expect(requests).toHaveLength(0);
      expect(text).not.toContain('[REDACTED]');
      expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(10 * 1024);
      expect(Object.keys(data.concepts)).toEqual(expect.arrayContaining(['improvement', 'step', 'configurationLock', 'writingAdvice', 'attachment']));
      expect(data.concepts.access).toContain(CALL_HEALTH_IMPROVEMENTS_DOCS_URL);
      expect(data.workflow.length).toBeGreaterThan(3);
    });

    test('lists every resource and every operation the tools advertise', async () => {
      const { data } = await readGuide();
      expect([...data.read.map(entry => entry.resource), 'guide'].sort()).toEqual((await enumOf(READ, 'resource')).sort());
      expect([...new Set(data.write.map(entry => entry.operation))].sort()).toEqual((await enumOf(WRITE, 'operation')).sort());
    });

    test('the usage pages name every resource and operation too', async () => {
      const page = (tool: string) => readFileSync(new URL(`../../docs/tools/${tool}/usage.md`, import.meta.url), 'utf8');
      for (const resource of await enumOf(READ, 'resource')) expect(page(READ)).toContain(resource);
      for (const operation of await enumOf(WRITE, 'operation')) expect(page(WRITE)).toContain(`\`${operation}\``);
    });

    // The guide's schemas come from the validators. A body the validator
    // takes must also fit the schema the guide shows for that operation.
    test.each(writes)('the schema shown for $route accepts the body the tool accepts', async (row) => {
      const { data } = await readGuide();
      const entry = data.write.find(candidate =>
        candidate.operation === row.args.operation && (candidate.id === 'none') === (row.args.id === undefined))!;
      expect(entry).toBeDefined();
      if (row.body === undefined) return expect(entry.body).toBeNull();
      const ajv = new Ajv({ strict: false });
      addFormats.default(ajv);
      expect(ajv.compile(entry.body!)(row.body)).toBe(true);
    });
  });
});
