import { afterAll, beforeAll, beforeEach, describe, expect, test } from '@jest/globals';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { VapiClient } from '@vapi-ai/server-sdk';
import { registerAllTools } from '../tools/index.js';

const ASSISTANT = '00000000-0000-4000-8000-0000000000a1';
const GOAL = '00000000-0000-4000-8000-0000000000b1';
const GOAL_2 = '00000000-0000-4000-8000-0000000000b2';
const ISSUE = '00000000-0000-4000-8000-0000000000c1';
const CALL = '00000000-0000-4000-8000-0000000000d1';
const window = { callTimeGte: '2026-11-15T00:00:00.000000Z', callTimeLt: '2026-11-29T00:00:00.000000Z' };

type Recorded = { method: string; path: string; query: Record<string, string[]>; body?: unknown; headers: Record<string, string> };
type Route = (request: Recorded) => Response | Error;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const goalRow = (goalId = GOAL, extra: object = {}) =>
  ({ goalId, goalVersion: '3', succeedsWhen: 'The caller books an appointment.', ...extra });
const goalsResponse = (...goals: object[]) =>
  json({ results: [{ assistantId: ASSISTANT, latestVersion: 'v4', goals }] });
const counts = { registeredCallCount: 12, eligibleCallCount: 10, ineligibleCallCount: 1, unassessedCallCount: 1,
  goalMetCount: 7, goalNotMetCount: 3, evaluatedCallCount: 10, analyzedCallCount: 11, goalMetRate: 0.7, goalNotMetRate: 0.3 };
const coverage = { asOf: window.callTimeLt, countsComplete: true, goal: { pending: 0, unavailable: 0, skipped: 0, error: 0, excluded: 1 },
  sweep: { state: 'idle' } };
const issue = {
  id: ISSUE, name: 'Fails to confirm time', status: 'active', rowVersion: 4, goalId: GOAL, categoryKey: 'booking_failure',
  summary: 'The agent ends before confirming.', assistant: { id: ASSISTANT, name: 'Front desk', latestVersion: 'v4' },
  affectedCallCount: 3, analyzedCallCount: 11, affectedCallRate: 3 / 11,
  dailySeries: [{ date: '2026-11-28', affectedCallCount: 3, analyzedCallCount: 11, affectedCallRate: 3 / 11 }],
  assistantVersions: [{ assistantVersionId: '00000000-0000-4000-8000-0000000000e1', assistantVersion: 'v4', affectedCallCount: 3, analyzedCallCount: 11 }],
  lastSeenAt: '2026-11-28T10:00:00.000000Z', coverage: { state: 'complete', asOf: window.callTimeLt },
};

describe('callHealth tool execution', () => {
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
        headers: Object.fromEntries(new Headers(init?.headers).entries()),
      };
      requests.push(request);
      const route = routes[`${request.method} ${request.path}`];
      if (!route) return json({ message: `unexpected ${request.method} ${request.path}` }, 500);
      const response = route(request);
      if (response instanceof Error) throw response;
      return response;
    };
    // The SDK default retries stay on, so the tests show writes opting out.
    const vapi = new VapiClient({ token: 'synthetic-token', baseUrl: 'https://api.vapi.test', fetch });
    server = new McpServer({ name: 'call-health-test', version: 'test' });
    registerAllTools(server, vapi, { goalWrites: true, callHealth: true });
    client = new Client({ name: 'call-health-test-client', version: 'test' });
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

  describe('list_goals', () => {
    test('reads the assistant goal list', async () => {
      routes['GET /call-health/assistant/goal'] = () => goalsResponse(goalRow(GOAL, { leaveOut: 'Spam calls' }));
      const { data } = await call('list_goals', { assistantId: ASSISTANT });
      expect(requests[0].query).toEqual({ assistantIds: [ASSISTANT] });
      expect(data).toEqual({ assistantId: ASSISTANT, latestVersion: 'v4', goals: [goalRow(GOAL, { leaveOut: 'Spam calls' })] });
    });

    test('explains a 404 as Call Health not enabled', async () => {
      routes['GET /call-health/assistant/goal'] = () => json({ code: 'not_found' }, 404);
      const { result } = await call('list_goals', { assistantId: ASSISTANT });
      expect(result.isError).toBe(true);
      expect(errorOf(result)).toEqual(expect.objectContaining({ status: 404, recovery: expect.stringContaining('Call Health is not enabled') }));
    });
  });

  describe('save_goal', () => {
    const saved = { orgId: ASSISTANT, assistantId: ASSISTANT, goalId: GOAL, goalVersion: '1', succeedsWhen: 'Booked', createdAt: window.callTimeLt };

    test('creates with a generated idempotency key and returns it', async () => {
      routes[`POST /assistant/${ASSISTANT}/goal`] = () => json(saved, 201);
      const { data } = await call('save_goal', { assistantId: ASSISTANT, succeedsWhen: '  Booked  ', leaveOut: null });
      expect(requests).toHaveLength(1);
      expect(requests[0].body).toEqual({ succeedsWhen: 'Booked' });
      const key = requests[0].headers['idempotency-key'];
      expect(key).toMatch(/^[0-9a-f-]{36}$/);
      expect(data).toEqual({ goal: saved, created: true, idempotency: key });
    });

    test('names the idempotency key when a create loses its response, and sends it once', async () => {
      routes[`POST /assistant/${ASSISTANT}/goal`] = () => json({}, 503);
      const { result } = await call('save_goal', { assistantId: ASSISTANT, succeedsWhen: 'Booked', leaveOut: 'Spam', idempotencyKey: 'retry-key-1' });
      expect(requests).toHaveLength(1);
      expect(requests[0].body).toEqual({ succeedsWhen: 'Booked', leaveOut: 'Spam' });
      expect(errorOf(result)).toEqual(expect.objectContaining({
        status: 503, outcome: 'uncertain', recovery: expect.stringContaining('idempotencyKey "retry-key-1"'),
      }));
    });

    test('replaces with the expected version and an explicit leaveOut', async () => {
      routes[`PUT /assistant/${ASSISTANT}/goal/${GOAL}`] = () => json({ ...saved, goalVersion: '4' });
      const { data } = await call('save_goal', {
        assistantId: ASSISTANT, goalId: GOAL, expectedGoalVersion: '3', succeedsWhen: 'Booked', leaveOut: null,
      });
      expect(requests[0].body).toEqual({ expectedGoalVersion: '3', succeedsWhen: 'Booked', leaveOut: null });
      expect(requests[0].headers['idempotency-key']).toBeUndefined();
      expect(data).toEqual({ goal: { ...saved, goalVersion: '4' }, created: false });
    });

    test('tells the agent to re-read after a version conflict', async () => {
      routes[`PUT /assistant/${ASSISTANT}/goal/${GOAL}`] = () => json({ message: 'conflict' }, 409);
      const { result } = await call('save_goal', {
        assistantId: ASSISTANT, goalId: GOAL, expectedGoalVersion: '3', succeedsWhen: 'Booked', leaveOut: 'Spam',
      });
      expect(requests).toHaveLength(1);
      expect(errorOf(result)).toEqual(expect.objectContaining({
        status: 409, outcome: 'failed', recovery: expect.stringContaining('run list_goals, confirm with the user'),
      }));
    });

    test.each([
      [{ goalId: GOAL, leaveOut: null }, 'expectedGoalVersion'],
      [{ goalId: GOAL, expectedGoalVersion: '3' }, 'leaveOut'],
      [{ goalId: GOAL, expectedGoalVersion: '3', leaveOut: null, idempotencyKey: 'k' }, 'idempotencyKey'],
      [{ expectedGoalVersion: '3' }, 'expectedGoalVersion'],
      [{ goalId: GOAL, expectedGoalVersion: 3, leaveOut: null }, 'expectedGoalVersion'],
    ])('rejects mode errors before any request: %j', async (args, field) => {
      const { result, text } = await call('save_goal', { assistantId: ASSISTANT, succeedsWhen: 'Booked', ...args });
      expect(result.isError).toBe(true);
      expect(text).toContain(`- ${field}:`);
      expect(requests).toHaveLength(0);
    });
  });

  describe('get_goal_performance', () => {
    const summary = {
      assistant: { id: ASSISTANT, name: 'Front desk' },
      goalDefinition: { goalId: GOAL, succeedsWhen: 'Booked' },
      goal: counts,
      results: [{ ...counts, date: '2026-11-28' }],
      seriesPage: { window, pageWindow: window },
      coverage,
      assistantVersions: [{ ...counts, assistantVersionId: null }],
    };

    test('resolves the only goal and defaults to the last 14 days with both bounds', async () => {
      routes['GET /call-health/assistant/goal'] = () => goalsResponse(goalRow());
      routes[`GET /call-health/assistant/${ASSISTANT}/summary`] = () => json(summary);
      const before = Date.now();
      const { data } = await call('get_goal_performance', { assistantId: ASSISTANT });
      expect(requests.map(request => request.path)).toEqual(['/call-health/assistant/goal', `/call-health/assistant/${ASSISTANT}/summary`]);
      const query = requests[1].query;
      expect(query.goalId).toEqual([GOAL]);
      expect(query.seriesLimit).toEqual(['100']);
      const lt = Date.parse(query.callTimeLt[0]);
      expect(lt).toBeGreaterThanOrEqual(before);
      expect(lt - Date.parse(query.callTimeGte[0])).toBe(14 * 86_400_000);
      expect(data).toEqual({
        assistant: summary.assistant,
        goal: summary.goalDefinition,
        window,
        timeZone: 'UTC',
        totals: { goalMetRate: 0.7, goalMetCount: 7, goalNotMetCount: 3, evaluatedCallCount: 10, eligibleCallCount: 10, ineligibleCallCount: 1, unassessedCallCount: 1 },
        daily: [{ date: '2026-11-28', goalMetCount: 7, goalNotMetCount: 3, evaluatedCallCount: 10, goalMetRate: 0.7 }],
        assistantVersions: [{ assistantVersion: null, goalMetRate: 0.7, goalMetCount: 7, goalNotMetCount: 3, evaluatedCallCount: 10, eligibleCallCount: 10, ineligibleCallCount: 1, unassessedCallCount: 1 }],
        coverage: { countsComplete: true, goal: coverage.goal },
      });
    });

    test('extends a lone callTimeGte to now rather than the API default of 7 days', async () => {
      routes[`GET /call-health/assistant/${ASSISTANT}/summary`] = () => json(summary);
      await call('get_goal_performance', { assistantId: ASSISTANT, goalId: GOAL, callTimeGte: '2026-01-01T00:00:00Z' });
      expect(requests[0].query.callTimeGte).toEqual(['2026-01-01T00:00:00Z']);
      expect(Date.parse(requests[0].query.callTimeLt[0])).toBeGreaterThan(Date.parse('2026-11-01T00:00:00Z'));
    });

    test('sends no default window with a series cursor', async () => {
      routes[`GET /call-health/assistant/${ASSISTANT}/summary`] = () =>
        json({ ...summary, seriesPage: { window, pageWindow: window, nextCursor: 'next_2' } });
      const { data } = await call('get_goal_performance', { assistantId: ASSISTANT, goalId: GOAL, seriesCursor: 'abc_1', timeZone: 'America/New_York' });
      expect(requests[0].query).toEqual({ goalId: [GOAL], timeZone: ['America/New_York'], seriesCursor: ['abc_1'], seriesLimit: ['100'] });
      expect(data.seriesNextCursor).toBe('next_2');
    });

    test('asks for goalId when the assistant has several goals', async () => {
      routes['GET /call-health/assistant/goal'] = () => goalsResponse(goalRow(GOAL), goalRow(GOAL_2));
      const { result, text } = await call('get_goal_performance', { assistantId: ASSISTANT });
      expect(result.isError).toBe(true);
      expect(text).toContain('pass goalId');
      expect(text).toContain(GOAL_2);
      expect(requests).toHaveLength(1);
    });
  });

  describe('list_goal_calls', () => {
    test('pages with the cursor alone and maps the calls', async () => {
      routes[`GET /call-health/assistant/${ASSISTANT}/call`] = () => json({
        results: [{ callId: CALL, callTime: window.callTimeLt, goalVersion: '3', processingState: 'completed', goalOutcome: 'goal_not_met',
          assistantVersionId: '00000000-0000-4000-8000-0000000000e1', assistantVersion: 'v4', primaryCategoryKey: 'booking_failure',
          issues: [{ id: ISSUE, categoryKey: 'booking_failure' }] }],
        nextCursor: 'page_3',
      });
      const { result } = await call('list_goal_calls', { assistantId: ASSISTANT, goalId: GOAL, outcome: 'goal_not_met', cursor: 'page_2' });
      expect(requests[0].query).toEqual({ goalId: [GOAL], outcome: ['goal_not_met'], cursor: ['page_2'] });
      expect(result.structuredContent).toEqual({
        results: [{ callId: CALL, callTime: window.callTimeLt, goalOutcome: 'goal_not_met', processingState: 'completed',
          assistantVersion: 'v4', issues: [{ id: ISSUE, category: 'booking_failure' }] }],
        pagination: { nextCursor: 'page_3' },
        goalId: GOAL,
      });
    });
  });

  describe('list_call_health_issues', () => {
    test('maps issues and both cursors', async () => {
      routes[`GET /call-health/assistant/${ASSISTANT}/issue`] = () => json({
        results: [issue], seriesPage: { window, pageWindow: window, nextCursor: 'series_2' },
        facets: { statuses: ['active', 'resolved', 'dismissed'] }, coverage,
      });
      const { result } = await call('list_call_health_issues', { assistantId: ASSISTANT, goalId: GOAL, status: 'active', limit: 100, ...window });
      expect(requests[0].query).toEqual({
        goalId: [GOAL], status: ['active'], callTimeGte: [window.callTimeGte], callTimeLt: [window.callTimeLt],
        limit: ['100'], seriesLimit: ['100'],
      });
      expect(result.structuredContent).toEqual({
        results: [{
          id: ISSUE, name: issue.name, summary: issue.summary, category: 'booking_failure', status: 'active', rowVersion: 4,
          affectedCallCount: 3, analyzedCallCount: 11, affectedCallRate: 3 / 11, lastSeenAt: issue.lastSeenAt,
          coverageState: 'complete', daily: issue.dailySeries,
        }],
        pagination: { nextCursor: null, seriesNextCursor: 'series_2' },
        goalId: GOAL, window, timeZone: 'UTC',
      });
    });
  });

  describe('get_call_health_issue', () => {
    const detail = { issue, seriesPage: { window, pageWindow: window }, definition: { problem: 'No confirmation', applicability: 'Booking calls' }, coverage };
    const affected = { results: [{ callId: CALL, assistantId: ASSISTANT, callTime: window.callTimeLt, callAvailability: 'available', assistantVersion: 'v4' }], nextCursor: 'calls_2', coverage };

    test('reads the detail and the first page of affected calls over the same window', async () => {
      routes[`GET /call-health/issue/${ISSUE}`] = () => json(detail);
      routes[`GET /call-health/issue/${ISSUE}/call`] = () => json(affected);
      const { data } = await call('get_call_health_issue', { issueId: ISSUE });
      expect(requests).toHaveLength(2);
      const [detailQuery, affectedQuery] = [requests.find(r => !r.path.endsWith('/call'))!.query, requests.find(r => r.path.endsWith('/call'))!.query];
      expect(affectedQuery).toEqual({ callTimeGte: detailQuery.callTimeGte, callTimeLt: detailQuery.callTimeLt });
      expect(detailQuery.seriesLimit).toEqual(['100']);
      expect(data).toEqual(expect.objectContaining({
        id: ISSUE, rowVersion: 4, coverageState: 'complete',
        definition: { problem: 'No confirmation', applicability: 'Booking calls' },
        assistant: issue.assistant,
        assistantVersions: [{ assistantVersion: 'v4', affectedCallCount: 3, analyzedCallCount: 11 }],
        affectedCalls: { results: [{ callId: CALL, callTime: window.callTimeLt, callAvailability: 'available', assistantVersion: 'v4' }], nextCursor: 'calls_2' },
      }));
    });

    test('continues only the affected calls with affectedCallsCursor', async () => {
      routes[`GET /call-health/issue/${ISSUE}/call`] = () => json(affected);
      const { data } = await call('get_call_health_issue', { issueId: ISSUE, affectedCallsCursor: 'calls_2' });
      expect(requests.map(r => [r.path, r.query])).toEqual([[`/call-health/issue/${ISSUE}/call`, { cursor: ['calls_2'] }]]);
      expect(data).toEqual({ id: ISSUE, affectedCalls: expect.objectContaining({ nextCursor: 'calls_2' }) });
    });

    test('continues only the detail with seriesCursor', async () => {
      routes[`GET /call-health/issue/${ISSUE}`] = () => json(detail);
      const { data } = await call('get_call_health_issue', { issueId: ISSUE, seriesCursor: 's_2', timeZone: 'Europe/Paris' });
      expect(requests.map(r => [r.path, r.query])).toEqual([[`/call-health/issue/${ISSUE}`, { timeZone: ['Europe/Paris'], seriesCursor: ['s_2'], seriesLimit: ['100'] }]]);
      expect(data.affectedCalls).toBeUndefined();
    });

    test('keeps the detail when the affected calls are refused', async () => {
      routes[`GET /call-health/issue/${ISSUE}`] = () => json(detail);
      routes[`GET /call-health/issue/${ISSUE}/call`] = () => json({ code: 'forbidden' }, 403);
      const { result, data } = await call('get_call_health_issue', { issueId: ISSUE });
      expect(result.isError).toBeFalsy();
      expect(data.affectedCalls).toEqual({ unavailable: expect.stringContaining('HTTP 403') });
    });

    test('fails when the issue detail is not found', async () => {
      routes[`GET /call-health/issue/${ISSUE}`] = () => json({ code: 'not_found' }, 404);
      routes[`GET /call-health/issue/${ISSUE}/call`] = () => json(affected);
      const { result } = await call('get_call_health_issue', { issueId: ISSUE });
      expect(errorOf(result)).toEqual(expect.objectContaining({ status: 404 }));
    });
  });

  describe('update_call_health_issue', () => {
    test('rejects a dismiss without a reason', async () => {
      const { result, text } = await call('update_call_health_issue', { issueId: ISSUE, action: 'dismiss', expectedRowVersion: 4 });
      expect(result.isError).toBe(true);
      expect(text).toContain('- reason:');
      expect(requests).toHaveLength(0);
    });

    test('sends the reason as the comment, once', async () => {
      routes[`PATCH /call-health/issue/${ISSUE}`] = () => json({ id: ISSUE, name: issue.name, status: 'dismissed', rowVersion: 5 });
      const { data } = await call('update_call_health_issue', { issueId: ISSUE, action: 'dismiss', expectedRowVersion: 4, reason: ' Test calls ' });
      expect(requests[0].body).toEqual({ action: 'dismiss', expectedRowVersion: 4, comment: 'Test calls' });
      expect(data).toEqual({ id: ISSUE, name: issue.name, status: 'dismissed', rowVersion: 5 });
    });

    test('says when nothing changed', async () => {
      routes[`PATCH /call-health/issue/${ISSUE}`] = () => json({ id: ISSUE, name: issue.name, status: 'resolved', rowVersion: 4 });
      const { data } = await call('update_call_health_issue', { issueId: ISSUE, action: 'resolve', expectedRowVersion: 4, reason: 'Fixed' });
      expect(data).toEqual(expect.objectContaining({ unchanged: true }));
    });

    test.each([
      [409, 'run get_call_health_issue, confirm with the user'],
      [422, 'no longer accepts a reason'],
    ])('explains HTTP %d', async (status, recovery) => {
      routes[`PATCH /call-health/issue/${ISSUE}`] = () => json({}, status);
      const { result } = await call('update_call_health_issue', { issueId: ISSUE, action: 'resolve', expectedRowVersion: 4, reason: 'Fixed' });
      expect(requests).toHaveLength(1);
      expect(errorOf(result)).toEqual(expect.objectContaining({ status, recovery: expect.stringContaining(recovery) }));
    });
  });

  describe('get_call_goal_evaluation', () => {
    const evaluation = (goalId: string) => ({
      callId: CALL, goalId, currentGoalVersion: '3',
      currentEvaluation: { assistantId: ASSISTANT, goalId, goalVersion: '3', callEndedAt: window.callTimeLt,
        processingState: 'completed', goalOutcome: 'goal_not_met', assistantVersion: 'v4' },
    });
    const assessment = { callId: CALL, assistantId: ASSISTANT, goalId: GOAL, assessmentState: 'complete', primaryCategoryKey: 'booking_failure',
      otherCategoryKeys: [], issues: [{ id: ISSUE, name: issue.name, status: 'active', rowVersion: 4, categoryKey: 'booking_failure' }] };

    test('with goalId, returns the outcome even when Call Health has no assessment', async () => {
      routes[`GET /call/${CALL}/goal-evaluation`] = () => json(evaluation(GOAL));
      routes[`GET /call-health/call/${CALL}`] = () => json({ code: 'not_found' }, 404);
      const { result, data } = await call('get_call_goal_evaluation', { callId: CALL, goalId: GOAL });
      expect(result.isError).toBeFalsy();
      expect(requests.every(request => request.query.goalId?.[0] === GOAL)).toBe(true);
      expect(data).toEqual({
        callId: CALL, assistantId: ASSISTANT,
        goals: [{ goalId: GOAL, hasEvaluation: true, goalOutcome: 'goal_not_met', processingState: 'completed', goalVersion: '3',
          assistantVersion: 'v4', callHealth: { unavailable: expect.any(String) } }],
      });
    });

    test('without goalId, reads the assistant goals and batches the evaluations', async () => {
      routes[`GET /call/${CALL}`] = () => json({ id: CALL, orgId: ASSISTANT, createdAt: window.callTimeLt, updatedAt: window.callTimeLt, assistantId: ASSISTANT });
      routes['GET /call-health/assistant/goal'] = () => goalsResponse(goalRow(GOAL), goalRow(GOAL_2));
      routes['POST /call/goal-evaluation/batch'] = () => json({ results: [evaluation(GOAL), { callId: CALL, goalId: GOAL_2 }] });
      routes[`GET /call-health/call/${CALL}`] = request => request.query.goalId[0] === GOAL ? json(assessment) : json({}, 404);
      const { data } = await call('get_call_goal_evaluation', { callId: CALL });
      expect(requests.find(r => r.path === '/call/goal-evaluation/batch')!.body).toEqual({
        evaluations: [{ callId: CALL, goalId: GOAL }, { callId: CALL, goalId: GOAL_2 }],
      });
      expect(data.goals).toEqual([
        expect.objectContaining({ goalId: GOAL, succeedsWhen: goalRow().succeedsWhen, hasEvaluation: true, callHealth: {
          assessmentState: 'complete', primaryCategory: 'booking_failure',
          issues: [{ id: ISSUE, name: issue.name, status: 'active', rowVersion: 4, category: 'booking_failure' }],
        } }),
        expect.objectContaining({ goalId: GOAL_2, hasEvaluation: false, callHealth: { unavailable: expect.any(String) } }),
      ]);
    });

    test('without goalId, explains a call that has no saved assistant', async () => {
      routes[`GET /call/${CALL}`] = () => json({ id: CALL, orgId: ASSISTANT, createdAt: window.callTimeLt, updatedAt: window.callTimeLt });
      const { result, text } = await call('get_call_goal_evaluation', { callId: CALL });
      expect(result.isError).toBe(true);
      expect(text).toContain('no saved assistant');
      expect(requests).toHaveLength(1);
    });
  });
});
