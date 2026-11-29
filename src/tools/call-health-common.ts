import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { VapiClient } from '@vapi-ai/server-sdk';

import { redactCredentials } from '../utils/credential-redaction.js';
import { extendedApiRequest } from './extended-api.js';
import { createSuccessResponse, type ToolRecovery } from './utils.js';

// Shared by the goal and Call Health issue tools. The hosted server replaces error bodies,
// so every recovery text depends on the HTTP status alone.
export const CALL_HEALTH_RECOVERY: ToolRecovery = {
  400: 'Check the arguments. If you passed a cursor, restart paging without it: a cursor works only with the filters, goal and window that produced it.',
  401: 'The credential was refused. Over the hosted Vapi MCP server (OAuth) these tools are not available yet; use a local server with a private API key meanwhile.',
  403: "The credential's role lacks permission for this operation.",
  404: 'Not found: check the ID. A 404 also means Call Health is not enabled for this organization or assistant, or the organization is outside the US region. Saving a goal with save_goal enables it for an assistant.',
};

export const DEFAULT_WINDOW_DAYS = 14;
const DAY_MS = 86_400_000;

type Window = { callTimeGte?: string; callTimeLt?: string };

// The API defaults to a 7-day window and, given one bound, extends it 7 days
// from that bound. The tools default to the last 14 days instead, and always
// send both bounds. A cursor carries its own window: any bound sent with it
// must equal the cursor's, so a continuation never gets a recomputed default.
export function windowQuery(input: Window, continuing: boolean, now = new Date()): Window {
  if (continuing || (input.callTimeGte && input.callTimeLt)) {
    return { callTimeGte: input.callTimeGte, callTimeLt: input.callTimeLt };
  }
  if (input.callTimeGte) return { callTimeGte: input.callTimeGte, callTimeLt: now.toISOString() };
  const callTimeLt = input.callTimeLt ?? now.toISOString();
  return {
    callTimeGte: new Date(Date.parse(callTimeLt) - DEFAULT_WINDOW_DAYS * DAY_MS).toISOString(),
    callTimeLt,
  };
}

// The same shape as the v1 list tools: the first text block is the results
// array and the second the pagination, also in structuredContent.
export function pagedResponse(results: unknown[], pagination: Record<string, unknown>, extra: Record<string, unknown> = {}): CallToolResult {
  const safe = redactCredentials({ results, pagination, ...extra }) as Record<string, unknown>;
  const { results: safeResults, ...rest } = safe;
  return {
    content: [
      ...createSuccessResponse(safeResults).content,
      { type: 'text' as const, text: JSON.stringify(rest) },
    ],
    structuredContent: safe,
  };
}

// A result the agent can act on without an API error, such as a goal it must choose.
export function guidanceError(text: string): CallToolResult {
  return { isError: true, content: [{ type: 'text' as const, text }] };
}

type ApiGoal = { goalId: string; goalVersion: string; succeedsWhen: string; leaveOut?: string };
export type AssistantGoals = { assistantId: string; latestVersion?: string; goals: ApiGoal[] };

export async function listGoals(vapiClient: VapiClient, assistantId: string): Promise<AssistantGoals> {
  const response = await extendedApiRequest<{ results: AssistantGoals[] }>(vapiClient, {
    method: 'GET', path: '/call-health/assistant/goal', query: { assistantIds: [assistantId] },
  });
  const row = response.results.find(result => result.assistantId.toLowerCase() === assistantId.toLowerCase());
  return {
    assistantId,
    ...(row?.latestVersion ? { latestVersion: row.latestVersion } : {}),
    goals: (row?.goals ?? []).map(goal => ({
      goalId: goal.goalId,
      goalVersion: goal.goalVersion,
      succeedsWhen: goal.succeedsWhen,
      ...(goal.leaveOut === undefined ? {} : { leaveOut: goal.leaveOut }),
    })),
  };
}

// The API requires goalId. The tools accept it optionally and, when omitted,
// use the assistant's only goal (one extra light read, no coverage query).
export async function resolveGoalId(
  vapiClient: VapiClient,
  assistantId: string,
  goalId: string | undefined
): Promise<{ goalId: string } | { error: CallToolResult }> {
  if (goalId) return { goalId };
  const { goals } = await listGoals(vapiClient, assistantId);
  if (goals.length === 1) return { goalId: goals[0].goalId };
  if (goals.length === 0) {
    return { error: guidanceError('This assistant has no goal. Create one with save_goal first.') };
  }
  return { error: guidanceError(
    'This assistant has several goals; pass goalId. Goals: ' +
    JSON.stringify(redactCredentials(goals.map(goal => ({ goalId: goal.goalId, succeedsWhen: goal.succeedsWhen }))))
  ) };
}

export const segment = (value: string) => encodeURIComponent(value);
