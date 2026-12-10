import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { withTargetId } from './target-id.js';

// Hand-written: these API routes are absent from the public OpenAPI spec the
// other schemas read. Field names follow the API so the mapping stays checkable.

// The API accepts RFC 3339 with a zone and at most 6 fractional digits.
const API_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;
const CURSOR = /^[A-Za-z0-9_-]+$/;

// Discovery advertises only the format; the full check runs at execution, as
// list_calls does for its timestamps.
const id = (description: string) => z.string().meta({ format: 'uuid' }).pipe(z.uuid()).describe(description);
const callTime = (description: string) => z.string().meta({ format: 'date-time' }).pipe(z.string().regex(API_TIMESTAMP))
  .optional().describe(description);
const cursor = (description: string) => z.string().min(1).max(2048).regex(CURSOR).optional().describe(description);

const assistantId = id('Assistant ID.');
const goalId = id('Goal ID from list_goals. Omit when the assistant has exactly one goal.').optional();
const window = {
  callTimeGte: callTime('Calls that ended at or after this time (RFC 3339). Default: 14 days before callTimeLt, or before now.'),
  callTimeLt: callTime('Calls that ended before this time (RFC 3339). Default: now.'),
};
const timeZone = z.string().min(1).max(64).regex(/^(?:UTC|[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)+)$/)
  .optional().describe('IANA time zone for daily buckets, such as America/New_York (default UTC). Resend it with seriesCursor.');
const seriesCursor = cursor('seriesNextCursor from the previous page of daily buckets. Resend the same filters and timeZone; omit the window.');
const limit = z.number().int().min(1).max(100).optional().describe('Maximum rows per page (1–100; default 20).');

export const ListGoalsInputSchema = z.strictObject({ assistantId });

// One flat schema for both modes (create without id, replace with it), so
// a mode error is one readable message. A create always sends an idempotency
// key, generated here when omitted so the error recovery can name it.
export const SaveGoalInputSchema = withTargetId(z.strictObject({
  assistantId,
  expectedGoalVersion: z.string().regex(/^[1-9][0-9]{0,18}$/).optional()
    .describe('Replace only: goalVersion from list_goals, as a string. A mismatch returns 409.'),
  succeedsWhen: z.string().trim().min(1).max(600).describe('What a successful call achieves, in plain language (1–600 characters).'),
  leaveOut: z.string().trim().min(1).max(300).nullable().optional()
    .describe('Calls the goal does not apply to (1–300 characters), or null for none. Required when replacing.'),
  idempotencyKey: z.string().min(1).max(255).regex(/^[\x20-\x7e]+$/).optional()
    .describe('Create only: reuse the returned key to retry a create safely. Generated when omitted.'),
}), 'goalId', id('Goal to replace. Omit to create a new goal.'), false).superRefine((input, ctx) => {
  if (input.id) {
    if (input.expectedGoalVersion === undefined) ctx.addIssue({
      code: 'custom', path: ['expectedGoalVersion'], message: 'Required when replacing a goal: pass goalVersion from list_goals.',
    });
    if (input.leaveOut === undefined) ctx.addIssue({
      code: 'custom', path: ['leaveOut'], message: 'Required when replacing a goal: pass the current leaveOut from list_goals to keep it, or null for none.',
    });
    if (input.idempotencyKey !== undefined) ctx.addIssue({
      code: 'custom', path: ['idempotencyKey'], message: 'Only for creating a goal; remove it when passing id.',
    });
  } else if (input.expectedGoalVersion !== undefined) ctx.addIssue({
    code: 'custom', path: ['expectedGoalVersion'], message: 'Only for replacing a goal; pass id too, or remove it to create a goal.',
  });
}).transform(input => input.id || input.idempotencyKey ? input : { ...input, idempotencyKey: randomUUID() });

export const GetGoalPerformanceInputSchema = withTargetId(z.strictObject({
  assistantId, ...window, timeZone, seriesCursor,
}), 'goalId', id('Goal ID from list_goals. Omit when the assistant has exactly one goal.'), false);

export const ListGoalCallsInputSchema = z.strictObject({
  assistantId, goalId,
  outcome: z.enum(['goal_met', 'goal_not_met', 'not_applicable']).optional().describe('Only calls with this goal outcome.'),
  processingState: z.enum(['pending', 'running', 'parked', 'unavailable', 'excluded', 'completed']).optional()
    .describe('Only calls in this evaluation state.'),
  ...window, limit,
  cursor: cursor('pagination.nextCursor from the previous page. Resend the same filters; omit the window.'),
});

export const ListCallHealthIssuesInputSchema = z.strictObject({
  assistantId, goalId,
  status: z.enum(['active', 'resolved', 'dismissed']).optional().describe('Only issues in this triage status (default: all).'),
  ...window, timeZone, limit,
  cursor: cursor('pagination.nextCursor from the previous page. Resend the same filters; omit the window.'),
  seriesCursor,
});

export const GetCallHealthIssueInputSchema = withTargetId(z.strictObject({
  ...window, timeZone,
  affectedCallsCursor: cursor('affectedCalls.nextCursor from a previous result. Returns only the next page of affected calls.'),
  seriesCursor: cursor('seriesNextCursor from a previous result. Returns only the issue detail. Resend the same timeZone; omit the window.'),
}), 'issueId', id('Issue ID from list_call_health_issues.'));

export const UpdateCallHealthIssueInputSchema = withTargetId(z.strictObject({
  action: z.enum(['resolve', 'dismiss', 'restore']).describe('resolve: fixed; dismiss: not a real problem; restore: make it active again.'),
  expectedRowVersion: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
    .describe('rowVersion from list_call_health_issues or get_call_health_issue. A mismatch returns 409.'),
  reason: z.string().trim().min(1).max(2048).optional().describe('Why, recorded in the issue history. Required to dismiss.'),
}).superRefine((input, ctx) => {
  if (input.action === 'dismiss' && input.reason === undefined) ctx.addIssue({
    code: 'custom', path: ['reason'], message: 'Required to dismiss an issue: say why it is not a real problem.',
  });
}), 'issueId', id('Issue ID.'));

export const GetCallGoalEvaluationInputSchema = withTargetId(z.strictObject({
  goalId: id('Goal ID. Omit to read every goal of the call\'s assistant (at most 3).').optional(),
}), 'callId', id('Call ID.'));
