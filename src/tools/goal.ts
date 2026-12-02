import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import { VapiClient } from '@vapi-ai/server-sdk';

import {
  GetGoalPerformanceInputSchema,
  ListGoalCallsInputSchema,
  ListGoalsInputSchema,
  SaveGoalInputSchema,
} from '../schemas/call-health.js';
import { readOnly } from './annotations.js';
import {
  CALL_HEALTH_RECOVERY,
  listGoals,
  pagedResponse,
  resolveGoalId,
  segment,
  windowQuery,
} from './call-health-common.js';
import { extendedApiRequest } from './extended-api.js';
import { createSuccessResponse } from './utils.js';
import { registerValidatedTool } from './validation.js';

// A replace overwrites the goal, and a create without the returned key can add
// a second one, so neither creates() nor updates() describes this tool.
const saveGoalAnnotations: ToolAnnotations = {
  title: 'Save Goal', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false,
};

const SERIES_LIMIT = 100;

type GoalCounts = {
  goalMetRate?: number; goalMetCount: number; goalNotMetCount: number; evaluatedCallCount: number;
  eligibleCallCount: number; ineligibleCallCount: number; unassessedCallCount: number;
};
type SeriesPage = { window: { callTimeGte: string; callTimeLt: string }; nextCursor?: string; timeZone?: string };
type Summary = {
  assistant: { id: string; name?: string; latestVersion?: string };
  goalDefinition: { goalId: string; succeedsWhen: string; leaveOut?: string | null };
  goal: GoalCounts;
  results: Array<GoalCounts & { date: string }>;
  seriesPage: SeriesPage;
  coverage: { countsComplete: boolean; goal: Record<string, number> };
  assistantVersions: Array<GoalCounts & { assistantVersionId: string | null; assistantVersion?: string }>;
};
type GoalCall = {
  callId: string; callTime: string; goalOutcome?: string; processingState: string;
  assistantVersion?: string; issues: Array<{ id: string; categoryKey: string }>;
};

const counts = (row: GoalCounts) => ({
  ...(row.goalMetRate === undefined ? {} : { goalMetRate: row.goalMetRate }),
  goalMetCount: row.goalMetCount,
  goalNotMetCount: row.goalNotMetCount,
  evaluatedCallCount: row.evaluatedCallCount,
  eligibleCallCount: row.eligibleCallCount,
  ineligibleCallCount: row.ineligibleCallCount,
  unassessedCallCount: row.unassessedCallCount,
});

export const registerGoalReadTools = (server: McpServer, vapiClient: VapiClient) => {
  registerValidatedTool(
    server,
    'list_goals',
    {
      description:
        "Lists an assistant's current goals: what a successful call achieves (succeedsWhen) and which calls the goal does not apply to (leaveOut). " +
        'Returns each goalId and goalVersion, which save_goal needs to replace a goal. ' +
        'A 404 means Call Health is not enabled for the assistant: saving its first goal with save_goal enables it.',
      inputSchema: ListGoalsInputSchema,
      annotations: readOnly('List Goals'),
      recovery: CALL_HEALTH_RECOVERY,
    },
    async (data) => createSuccessResponse(await listGoals(vapiClient, data.assistantId))
  );

  registerValidatedTool(
    server,
    'get_goal_performance',
    {
      description:
        "Gets how often an assistant's calls meet a goal: goalMetRate (met / evaluated), eligible and ineligible counts, a daily series and a split by assistant version. " +
        'Defaults to the last 14 days. When coverage.countsComplete is false, the numbers are still filling in. ' +
        'Daily buckets come at most 100 dates per page, oldest first; continue with seriesNextCursor as seriesCursor.',
      inputSchema: GetGoalPerformanceInputSchema,
      annotations: readOnly('Get Goal Performance'),
      recovery: CALL_HEALTH_RECOVERY,
    },
    async (data) => {
      const resolved = await resolveGoalId(vapiClient, data.assistantId, data.goalId);
      if ('error' in resolved) return resolved.error;
      const summary = await extendedApiRequest<Summary>(vapiClient, {
        method: 'GET',
        path: `/call-health/assistant/${segment(data.assistantId)}/summary`,
        query: {
          goalId: resolved.goalId,
          ...windowQuery(data, data.seriesCursor !== undefined),
          timeZone: data.timeZone,
          seriesCursor: data.seriesCursor,
          seriesLimit: SERIES_LIMIT,
        },
      });
      return createSuccessResponse({
        assistant: summary.assistant,
        goal: summary.goalDefinition,
        window: summary.seriesPage.window,
        timeZone: summary.seriesPage.timeZone ?? 'UTC',
        totals: counts(summary.goal),
        daily: summary.results.map(row => ({
          date: row.date,
          goalMetCount: row.goalMetCount,
          goalNotMetCount: row.goalNotMetCount,
          evaluatedCallCount: row.evaluatedCallCount,
          ...(row.goalMetRate === undefined ? {} : { goalMetRate: row.goalMetRate }),
        })),
        assistantVersions: summary.assistantVersions.map(row => ({
          assistantVersion: row.assistantVersion ?? null,
          ...counts(row),
        })),
        coverage: { countsComplete: summary.coverage.countsComplete, goal: summary.coverage.goal },
        ...(summary.seriesPage.nextCursor ? { seriesNextCursor: summary.seriesPage.nextCursor } : {}),
      });
    }
  );

  registerValidatedTool(
    server,
    'list_goal_calls',
    {
      description:
        "Lists an assistant's calls with their goal outcome, newest first, for example only goal_not_met calls. " +
        'Each call lists the Call Health issues it belongs to. Defaults to the last 14 days and 20 calls per page. ' +
        'Continue with pagination.nextCursor as cursor, resending the same filters. Use get_call for a call\'s transcript.',
      inputSchema: ListGoalCallsInputSchema,
      annotations: readOnly('List Goal Calls'),
      recovery: CALL_HEALTH_RECOVERY,
    },
    async (data) => {
      const resolved = await resolveGoalId(vapiClient, data.assistantId, data.goalId);
      if ('error' in resolved) return resolved.error;
      const page = await extendedApiRequest<{ results: GoalCall[]; nextCursor?: string }>(vapiClient, {
        method: 'GET',
        path: `/call-health/assistant/${segment(data.assistantId)}/call`,
        query: {
          goalId: resolved.goalId,
          outcome: data.outcome,
          processingState: data.processingState,
          ...windowQuery(data, data.cursor !== undefined),
          limit: data.limit,
          cursor: data.cursor,
        },
      });
      // goalVersion is always the current revision; issues carry the categories.
      const results = page.results.map(call => ({
        callId: call.callId,
        callTime: call.callTime,
        ...(call.goalOutcome ? { goalOutcome: call.goalOutcome } : {}),
        processingState: call.processingState,
        ...(call.assistantVersion ? { assistantVersion: call.assistantVersion } : {}),
        issues: call.issues.map(({ id, categoryKey }) => ({ id, category: categoryKey })),
      }));
      return pagedResponse(results, { nextCursor: page.nextCursor ?? null }, { goalId: resolved.goalId });
    }
  );
};

// Goal writes follow the call-health flag; the reads above follow Call Health enrollment, which a write sets.
export const registerSaveGoalTool = (server: McpServer, vapiClient: VapiClient) => {
  registerValidatedTool(
    server,
    'save_goal',
    {
      description:
        'Creates or replaces a goal for an assistant. Confirm the goal text with the user first. ' +
        'Create: omit goalId; returns the idempotency key used (as idempotency): a retry passing it as idempotencyKey with the same fields returns the same goal. ' +
        'Replace: pass goalId, expectedGoalVersion and leaveOut from list_goals (leaveOut null removes it); both fields are replaced. ' +
        'Saving enables Call Health for the assistant and re-scores its calls from the last 30 days; a replace also starts a fresh issue list for the goal. ' +
        'An assistant can have at most 30 goals, and an organization at most 1,000 Call Health assistants.',
      inputSchema: SaveGoalInputSchema,
      annotations: saveGoalAnnotations,
      // Both modes start paid re-scoring.
      _meta: { 'anthropic/requiresUserInteraction': true },
      recovery: (data) => data.goalId
        ? {
            ...CALL_HEALTH_RECOVERY,
            403: "The credential's role cannot edit assistants, or goal editing is not enabled for this organization yet.",
            404: 'The assistant was not found, or the organization is outside the US region, where goals are not available.',
            409: 'The goal changed since expectedGoalVersion was read, or goalId does not exist. The write may already have applied: run list_goals, confirm with the user, then retry with the current goalVersion.',
            uncertain: 'Run list_goals and compare goalVersion before retrying.',
          }
        : {
            ...CALL_HEALTH_RECOVERY,
            400: 'Check the fields. A create also fails when the assistant has 30 goals or the organization has 1,000 Call Health assistants.',
            403: "The credential's role cannot edit assistants, or goal editing is not enabled for this organization yet.",
            404: 'The assistant was not found, or the organization is outside the US region, where goals are not available.',
            409: 'This idempotencyKey was already used for a different goal. Run list_goals to see what is saved; use a new key only for a new goal.',
            uncertain: `Run list_goals to check whether the goal was saved. To retry safely, send the same fields with idempotencyKey "${data.idempotencyKey}": a repeat returns the original goal instead of adding one.`,
          },
    },
    async (data) => {
      const path = `/assistant/${segment(data.assistantId)}/goal`;
      const leaveOut = data.leaveOut ?? null;
      // A lost response after a committed write must not be retried by the SDK.
      if (data.goalId) {
        const goal = await extendedApiRequest(vapiClient, {
          method: 'PUT',
          path: `${path}/${segment(data.goalId)}`,
          body: { expectedGoalVersion: data.expectedGoalVersion, succeedsWhen: data.succeedsWhen, leaveOut },
          maxRetries: 0,
        });
        return createSuccessResponse({ goal, created: false });
      }
      const goal = await extendedApiRequest(vapiClient, {
        method: 'POST',
        path,
        body: { succeedsWhen: data.succeedsWhen, ...(leaveOut === null ? {} : { leaveOut }) },
        headers: { 'Idempotency-Key': data.idempotencyKey! },
        maxRetries: 0,
      });
      return createSuccessResponse({ goal, created: true, idempotency: data.idempotencyKey });
    }
  );
};
