import { z } from 'zod';

// Hand-written against the API's own body schemas in VapiAI/vapi
// (apps/api/src/call-health/improvement/*BodySchema.ts, main at 0eaf84e3dd).
// These routes are absent from the public OpenAPI spec. Field names and limits
// follow the API so the mapping stays checkable; the rules the API refines
// are checked here too, so a mistake is named before any request.

const id = (description: string) => z.string().meta({ format: 'uuid' }).pipe(z.uuid()).describe(description);
const dateTime = (description: string) => z.string().meta({ format: 'date-time' })
  .pipe(z.iso.datetime({ offset: true })).optional().describe(description);

const VERSION_LABEL = /^v[1-9][0-9]*$/;
const versionLabel = (description: string) => z.string().regex(VERSION_LABEL).describe(description);

const uniqueIssueIds = (description: string) => z.array(id('Issue ID.')).min(1).max(20)
  .refine(ids => new Set(ids).size === ids.length, { message: 'An issue may appear once.' })
  .describe(description);

const requestText = z.string().min(1).max(8192).optional();

// The fixed list of things in an assistant a draft may change and a lock may name.
const LEVERS = [
  'system_prompt', 'first_message', 'model_provider', 'model', 'voice_provider', 'voice',
  'transcriber_provider', 'transcriber', 'transcriber_language', 'temperature', 'reasoning_effort',
  'inline_tools', 'attached_tools', 'pinned_tools',
] as const;
// The levers that say which tools an assistant holds: a lock on one can only be unchanged.
const TOOL_LEVERS: readonly string[] = ['inline_tools', 'attached_tools', 'pinned_tools'];
const LOCK_OPERATORS = ['unchanged', 'equals', 'one_of', 'contains_text'] as const;
const CHANGE_REQUEST_REASONS = [
  'wrong_cause', 'different_lever', 'smaller_change', 'different_wording', 'keep_part', 'too_risky', 'not_allowed', 'preference',
] as const;
const STEP_REPORT_FIELDS = [
  'appliedAssistantVersionId', 'revertedAssistantVersionId', 'appliedToolVersionId',
  'revertedToolVersionId', 'appliedExternallyAt', 'revertedExternallyAt',
] as const;

const improvementId = id('Improvement ID.');

export const RequestImprovementInputSchema = z.strictObject({
  assistantId: id('Assistant to improve.'),
  issueIds: uniqueIssueIds('Open issues of this assistant to fix, from list_call_health_issues (1–20).'),
  requestText: requestText.describe('What you want, in words, such as "keep the greeting" (up to 8192 characters).'),
});

export const ListImprovementsInputSchema = z.strictObject({ assistantId: id('Assistant ID.') });

export const GetImprovementInputSchema = z.strictObject({
  id: improvementId,
  version: versionLabel('A version label, such as v2. Omit for the improvement and its newest version.').optional(),
});

export const RequestImprovementVersionInputSchema = z.strictObject({
  id: improvementId,
  changeRequestReason: z.enum(CHANGE_REQUEST_REASONS).optional()
    .describe('Why the previous draft was not right. Needs a drafted version to ask from.'),
  requestText: requestText.describe('What should be different, in words (up to 8192 characters).'),
  parentVersion: versionLabel('Version to ask from, such as v1. Default: the newest drafted version.').optional(),
  issueIds: uniqueIssueIds('The whole set of issues this version is about. Omit to carry the parent version\'s issues.').optional(),
});

const stepReport = z.strictObject({
  id: id('Step ID, from the version\'s steps.'),
  appliedAssistantVersionId: id('assistantChange step done: the assistant version the save returned.').optional(),
  revertedAssistantVersionId: id('assistantChange step undone: the assistant version the undo returned.').optional(),
  appliedToolVersionId: id('toolChange or newTool step done: the tool version the save returned.').optional(),
  revertedToolVersionId: id('toolChange or newTool step undone: the tool version the undo returned.').optional(),
  appliedExternallyAt: dateTime('externalFix step done: when the work was done (RFC 3339).'),
  revertedExternallyAt: dateTime('externalFix step undone: when it was undone (RFC 3339).'),
}).refine(entry => STEP_REPORT_FIELDS.filter(field => entry[field] !== undefined).length === 1, {
  message: `Give exactly one of ${STEP_REPORT_FIELDS.join(', ')}.`,
});

export const ReportImprovementStepsInputSchema = z.strictObject({
  id: improvementId,
  version: versionLabel('The version the steps belong to, such as v1.'),
  steps: z.array(stepReport).min(1).max(50).describe('1–50 steps, each once, each with exactly one field.'),
}).superRefine((input, ctx) => {
  if (new Set(input.steps.map(step => step.id)).size !== input.steps.length) ctx.addIssue({
    code: 'custom', path: ['steps'], message: 'A step may appear once in a report.',
  });
});

export const NoInputSchema = z.strictObject({});

export const CreateConfigurationLockInputSchema = z.strictObject({
  lockedLever: z.enum(LEVERS).optional().describe('The assistant setting the lock is about. Give this or lockedToolId.'),
  lockedToolId: id('A saved tool no draft may change. Give this or lockedLever.').optional(),
  lockOperator: z.enum(LOCK_OPERATORS).describe(
    'unchanged: drafts may not change it. equals: it must be lockValue. one_of: it must be one of lockValue. ' +
    'contains_text: it must contain lockValue. A tool, inline_tools, attached_tools and pinned_tools take unchanged only.'
  ),
  lockValue: z.union([z.string().min(1).max(8192), z.array(z.string().min(1).max(512)).min(1).max(50)]).optional()
    .describe('A list for one_of, text for equals and contains_text; leave out for unchanged.'),
}).superRefine((input, ctx) => {
  if ((input.lockedLever === undefined) === (input.lockedToolId === undefined)) ctx.addIssue({
    code: 'custom', path: ['lockedLever'], message: 'Give exactly one of lockedLever and lockedToolId.',
  });
  if (input.lockOperator !== 'unchanged' && (input.lockedToolId !== undefined || TOOL_LEVERS.includes(input.lockedLever ?? ''))) {
    ctx.addIssue({
      code: 'custom', path: ['lockOperator'],
      message: 'A lock on a tool, or on inline_tools, attached_tools or pinned_tools, can only be unchanged.',
    });
  }
  if ((input.lockOperator === 'unchanged') !== (input.lockValue === undefined)) ctx.addIssue({
    code: 'custom', path: ['lockValue'], message: 'Required for every operator except unchanged, where it must be left out.',
  });
  if (input.lockValue !== undefined && (input.lockOperator === 'one_of') !== Array.isArray(input.lockValue)) ctx.addIssue({
    code: 'custom', path: ['lockValue'], message: 'one_of takes a list of values; equals and contains_text take text.',
  });
});

export const CreateWritingAdviceInputSchema = z.strictObject({
  adviceText: z.string().min(1).max(4096).describe('The advice, in your own words (up to 4096 characters).'),
});

const constraintIds = {
  configurationLockId: id('A configuration lock, from list_call_health_configuration_locks.').optional(),
  writingAdviceId: id('Writing advice, from list_call_health_writing_advice.').optional(),
};

export const AttachConstraintInputSchema = z.strictObject({
  assistantId: id('Assistant the constraint applies to.'),
  ...constraintIds,
}).superRefine((input, ctx) => {
  if ((input.configurationLockId === undefined) === (input.writingAdviceId === undefined)) ctx.addIssue({
    code: 'custom', path: ['configurationLockId'], message: 'Give exactly one of configurationLockId and writingAdviceId.',
  });
});

export const ListConstraintAttachmentsInputSchema = z.strictObject({
  assistantId: id('Only attachments for this assistant: what is in force for it.').optional(),
  configurationLockId: constraintIds.configurationLockId.describe('Only attachments of this lock.'),
  writingAdviceId: constraintIds.writingAdviceId.describe('Only attachments of this advice.'),
});

export const ByIdInputSchema = (description: string) => z.strictObject({ id: id(description) });
