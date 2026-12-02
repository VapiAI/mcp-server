import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { VapiClient, VapiError } from '@vapi-ai/server-sdk';

import {
  GetCallGoalEvaluationInputSchema,
  GetCallHealthIssueInputSchema,
  ListCallHealthIssuesInputSchema,
  UpdateCallHealthIssueInputSchema,
} from '../schemas/call-health.js';
import { readOnly, updates } from './annotations.js';
import {
  CALL_HEALTH_RECOVERY,
  guidanceError,
  listGoals,
  pagedResponse,
  resolveGoalId,
  segment,
  windowQuery,
} from './call-health-common.js';
import { extendedApiRequest } from './extended-api.js';
import { registerGoalReadTools } from './goal.js';
import { createSuccessResponse } from './utils.js';
import { registerValidatedTool } from './validation.js';

const SERIES_LIMIT = 100;
// get_call_goal_evaluation without goalId reads Call Health once per goal.
const MAX_GOALS_WITHOUT_ID = 3;

type SeriesPage = { window: { callTimeGte: string; callTimeLt: string }; nextCursor?: string; timeZone?: string };
type VersionRow = {
  assistantVersionId: string | null; assistantVersion?: string;
  affectedCallCount: number; analyzedCallCount: number; affectedCallRate?: number;
};
type Issue = {
  id: string; name: string; status: string; rowVersion: number; goalId: string; categoryKey: string; summary: string;
  assistant: { id: string; name?: string; latestVersion?: string };
  affectedCallCount: number; analyzedCallCount: number; affectedCallRate?: number;
  dailySeries: Array<{ date: string; affectedCallCount: number; analyzedCallCount: number; affectedCallRate?: number }>;
  assistantVersions: VersionRow[];
  lastSeenAt?: string | null;
  coverage: { state: string; asOf: string };
};
type IssueDetail = {
  issue: Issue;
  seriesPage: SeriesPage;
  definition: { problem: string | null; applicability: string | null };
};
type AffectedCalls = {
  results: Array<{ callId: string; callTime: string; callAvailability: string; assistantVersion?: string }>;
  nextCursor?: string;
};
type CurrentEvaluation = {
  callId: string; goalId: string; currentGoalVersion?: string;
  currentEvaluation?: {
    assistantId: string; goalVersion: string; processingState: string; goalOutcome?: string; assistantVersion?: string;
  };
};
type CallAssessment = {
  assistantId: string; assessmentState: string; primaryCategoryKey?: string;
  issues: Array<{ id: string; name: string; status: string; rowVersion: number; categoryKey: string }>;
};

// Output names avoid "key": the credential redaction masks any field whose
// name contains it, so categoryKey is returned as category.
// List fields shared by list_call_health_issues and get_call_health_issue.
const issueFields = (issue: Issue) => ({
  id: issue.id,
  name: issue.name,
  summary: issue.summary,
  category: issue.categoryKey,
  status: issue.status,
  rowVersion: issue.rowVersion,
  affectedCallCount: issue.affectedCallCount,
  analyzedCallCount: issue.analyzedCallCount,
  ...(issue.affectedCallRate === undefined ? {} : { affectedCallRate: issue.affectedCallRate }),
  ...(issue.lastSeenAt ? { lastSeenAt: issue.lastSeenAt } : {}),
  coverageState: issue.coverage.state,
  daily: issue.dailySeries,
});

const affectedCallsPage = (page: AffectedCalls) => ({
  results: page.results.map(call => ({
    callId: call.callId,
    callTime: call.callTime,
    callAvailability: call.callAvailability,
    ...(call.assistantVersion ? { assistantVersion: call.assistantVersion } : {}),
  })),
  nextCursor: page.nextCursor ?? null,
});

const isStatus = (error: unknown, ...statuses: number[]) =>
  error instanceof VapiError && error.statusCode !== undefined && statuses.includes(error.statusCode);

export const registerCallHealthTools = (server: McpServer, vapiClient: VapiClient) => {
  registerGoalReadTools(server, vapiClient);

  registerValidatedTool(
    server,
    'list_call_health_issues',
    {
      description:
        "Lists Call Health issues for an assistant's goal: recurring reasons its calls fail, each with a summary, category, triage status, affected and analyzed call counts, and a daily series. " +
        'Defaults to the last 14 days. coverageState complete means the counts are final. ' +
        'Rows are ordered by ID, not impact: to rank them, page with limit 100 until pagination.nextCursor is null. ' +
        'Pass an issue id to get_call_health_issue for its definition and affected calls.',
      inputSchema: ListCallHealthIssuesInputSchema,
      annotations: readOnly('List Call Health Issues'),
      recovery: CALL_HEALTH_RECOVERY,
    },
    async (data) => {
      const resolved = await resolveGoalId(vapiClient, data.assistantId, data.goalId);
      if ('error' in resolved) return resolved.error;
      const page = await extendedApiRequest<{ results: Issue[]; seriesPage: SeriesPage; nextCursor?: string }>(vapiClient, {
        method: 'GET',
        path: `/call-health/assistant/${segment(data.assistantId)}/issue`,
        query: {
          goalId: resolved.goalId,
          status: data.status,
          ...windowQuery(data, data.cursor !== undefined || data.seriesCursor !== undefined),
          timeZone: data.timeZone,
          limit: data.limit,
          cursor: data.cursor,
          seriesCursor: data.seriesCursor,
          seriesLimit: SERIES_LIMIT,
        },
      });
      return pagedResponse(
        page.results.map(issueFields),
        {
          nextCursor: page.nextCursor ?? null,
          ...(page.seriesPage.nextCursor ? { seriesNextCursor: page.seriesPage.nextCursor } : {}),
        },
        { goalId: resolved.goalId, window: page.seriesPage.window, timeZone: page.seriesPage.timeZone ?? 'UTC' }
      );
    }
  );

  registerValidatedTool(
    server,
    'get_call_health_issue',
    {
      description:
        'Gets one Call Health issue: its definition (problem, applicability), assistant, counts by assistant version, daily series, and the first 20 affected calls. ' +
        'Defaults to the last 14 days. Pass affectedCalls.nextCursor as affectedCallsCursor for more calls. ' +
        'For the assistant configuration, call get_assistant with assistant.id; for a call transcript, get_call.',
      inputSchema: GetCallHealthIssueInputSchema,
      annotations: readOnly('Get Call Health Issue'),
      recovery: CALL_HEALTH_RECOVERY,
    },
    async (data) => {
      const issuePath = `/call-health/issue/${segment(data.issueId)}`;
      // A cursor continues one part only; the other read would restart it.
      const readDetail = data.affectedCallsCursor === undefined || data.seriesCursor !== undefined;
      const readAffected = data.seriesCursor === undefined || data.affectedCallsCursor !== undefined;
      const now = new Date();
      const [detail, affected] = await Promise.allSettled([
        readDetail
          ? extendedApiRequest<IssueDetail>(vapiClient, {
              method: 'GET',
              path: issuePath,
              query: {
                ...windowQuery(data, data.seriesCursor !== undefined, now),
                timeZone: data.timeZone,
                seriesCursor: data.seriesCursor,
                seriesLimit: SERIES_LIMIT,
              },
            })
          : Promise.resolve(undefined),
        readAffected
          ? extendedApiRequest<AffectedCalls>(vapiClient, {
              method: 'GET',
              path: `${issuePath}/call`,
              query: {
                ...windowQuery(data, data.affectedCallsCursor !== undefined, now),
                cursor: data.affectedCallsCursor,
              },
            })
          : Promise.resolve(undefined),
      ]);
      if (detail.status === 'rejected') throw detail.reason;
      // Affected calls need call and log read permissions the detail does not.
      // Keep the detail when only that part is refused or absent.
      if (affected.status === 'rejected' && !(detail.value && isStatus(affected.reason, 403, 404))) {
        throw affected.reason;
      }
      const affectedCalls = affected.status === 'rejected'
        ? { unavailable: `The affected-calls read returned HTTP ${(affected.reason as VapiError).statusCode}: the credential may lack call or log read permission, or no calls matched the window.` }
        : affected.value && affectedCallsPage(affected.value);
      if (!detail.value) return createSuccessResponse({ id: data.issueId, affectedCalls });
      const { issue, seriesPage, definition } = detail.value;
      return createSuccessResponse({
        ...issueFields(issue),
        definition: { problem: definition.problem, applicability: definition.applicability },
        assistant: issue.assistant,
        assistantVersions: issue.assistantVersions.map(({ assistantVersionId: _id, ...row }) => ({
          ...row, assistantVersion: row.assistantVersion ?? null,
        })),
        window: seriesPage.window,
        timeZone: seriesPage.timeZone ?? 'UTC',
        ...(seriesPage.nextCursor ? { seriesNextCursor: seriesPage.nextCursor } : {}),
        ...(affectedCalls ? { affectedCalls } : {}),
      });
    }
  );

  registerValidatedTool(
    server,
    'update_call_health_issue',
    {
      description:
        'Triages a Call Health issue: resolve it (fixed), dismiss it (not a real problem; reason required), or restore it to active. Confirm with the user first. ' +
        'Pass rowVersion from list_call_health_issues or get_call_health_issue as expectedRowVersion. ' +
        'An issue already in the requested state is returned unchanged, and its reason is not recorded.',
      inputSchema: UpdateCallHealthIssueInputSchema,
      annotations: updates('Update Call Health Issue'),
      recovery: {
        ...CALL_HEALTH_RECOVERY,
        409: 'The issue changed since expectedRowVersion was read. The change may already have applied: run get_call_health_issue, confirm with the user, then retry with the current rowVersion.',
        422: 'This issue no longer accepts a reason because its call data was erased. Resolve or restore it without a reason, or dismiss it from the Vapi dashboard.',
        uncertain: 'Run get_call_health_issue to check the status before retrying.',
      },
    },
    async (data) => {
      const issue = await extendedApiRequest<{ id: string; name: string; status: string; rowVersion: number }>(vapiClient, {
        method: 'PATCH',
        path: `/call-health/issue/${segment(data.issueId)}`,
        body: {
          action: data.action,
          expectedRowVersion: data.expectedRowVersion,
          ...(data.reason === undefined ? {} : { comment: data.reason }),
        },
        maxRetries: 0,
      });
      const result = { id: issue.id, name: issue.name, status: issue.status, rowVersion: issue.rowVersion };
      return createSuccessResponse(issue.rowVersion === data.expectedRowVersion
        ? { ...result, unchanged: true, note: 'The issue was already in this state; nothing changed and the reason was not recorded.' }
        : result);
    }
  );

  registerValidatedTool(
    server,
    'get_call_goal_evaluation',
    {
      description:
        "Gets one call's goal outcome and the Call Health issues it was assigned to. Without goalId, reads every goal of the call's assistant (at most 3). " +
        'A goal with hasEvaluation false has no evaluation for this call. callHealth.unavailable means Call Health has no assessment for it.',
      inputSchema: GetCallGoalEvaluationInputSchema,
      annotations: readOnly('Get Call Goal Evaluation'),
      recovery: {
        ...CALL_HEALTH_RECOVERY,
        404: 'The call was not found, or (without goalId) Call Health is not enabled for its assistant or organization. Pass goalId to read the goal outcome alone.',
      },
    },
    async (data) => {
      const callHealthFor = async (goalId: string) => {
        try {
          return await extendedApiRequest<CallAssessment>(vapiClient, {
            method: 'GET', path: `/call-health/call/${segment(data.callId)}`, query: { goalId },
          });
        } catch (error) {
          if (isStatus(error, 404)) return undefined;
          throw error;
        }
      };

      let assistantId: string | undefined;
      let goals: Array<{ goalId: string; succeedsWhen?: string }>;
      let evaluations: CurrentEvaluation[];
      let assessments: Array<CallAssessment | undefined>;
      if (data.goalId) {
        goals = [{ goalId: data.goalId }];
        const [evaluation, assessment] = await Promise.all([
          extendedApiRequest<CurrentEvaluation>(vapiClient, {
            method: 'GET', path: `/call/${segment(data.callId)}/goal-evaluation`, query: { goalId: data.goalId },
          }),
          callHealthFor(data.goalId),
        ]);
        evaluations = [evaluation];
        assessments = [assessment];
        assistantId = evaluation.currentEvaluation?.assistantId ?? assessment?.assistantId;
      } else {
        const call = await vapiClient.calls.get({ id: data.callId });
        assistantId = call.assistantId;
        if (!assistantId) {
          return guidanceError('This call has no saved assistant (for example a transient or squad call), and goals belong to saved assistants.');
        }
        goals = (await listGoals(vapiClient, assistantId)).goals;
        if (goals.length === 0) return guidanceError("The call's assistant has no goal.");
        if (goals.length > MAX_GOALS_WITHOUT_ID) {
          return guidanceError(`The call's assistant has ${goals.length} goals; pass goalId. Goal IDs: ${goals.map(goal => goal.goalId).join(', ')}`);
        }
        [evaluations, assessments] = await Promise.all([
          extendedApiRequest<{ results: CurrentEvaluation[] }>(vapiClient, {
            method: 'POST',
            path: '/call/goal-evaluation/batch',
            body: { evaluations: goals.map(goal => ({ callId: data.callId, goalId: goal.goalId })) },
          }).then(response => response.results),
          Promise.all(goals.map(goal => callHealthFor(goal.goalId))),
        ]);
      }

      return createSuccessResponse({
        callId: data.callId,
        ...(assistantId ? { assistantId } : {}),
        goals: goals.map((goal, index) => {
          const evaluation = evaluations[index]?.currentEvaluation;
          const assessment = assessments[index];
          return {
            goalId: goal.goalId,
            ...(goal.succeedsWhen === undefined ? {} : { succeedsWhen: goal.succeedsWhen }),
            hasEvaluation: evaluation !== undefined,
            ...(evaluation ? {
              ...(evaluation.goalOutcome ? { goalOutcome: evaluation.goalOutcome } : {}),
              processingState: evaluation.processingState,
              goalVersion: evaluation.goalVersion,
              ...(evaluation.assistantVersion ? { assistantVersion: evaluation.assistantVersion } : {}),
            } : {}),
            callHealth: assessment
              ? {
                  assessmentState: assessment.assessmentState,
                  ...(assessment.primaryCategoryKey ? { primaryCategory: assessment.primaryCategoryKey } : {}),
                  issues: assessment.issues.map(({ id, name, status, rowVersion, categoryKey }) =>
                    ({ id, name, status, rowVersion, category: categoryKey })),
                }
              : { unavailable: 'Call Health has no assessment of this call for this goal, or is not enabled for it.' },
          };
        }),
      });
    }
  );
};
