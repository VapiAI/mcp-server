import { z } from 'zod';

// Hand-written against the API's own body schemas in VapiAI/vapi
// (apps/api/src/call-health/improvement/*BodySchema.ts, main at 0eaf84e3dd):
// these routes are absent from the public OpenAPI spec. Field names and limits
// follow the API, and the rules the API refines are checked here too, so a
// mistake is named before any request.

const uuid = () => z.string().meta({ format: 'uuid' }).pipe(z.uuid());
const id = (description: string) => uuid().describe(description);
const dateTime = (description: string) => z.string().meta({ format: 'date-time' })
  .pipe(z.iso.datetime({ offset: true })).optional().describe(description);
const versionLabel = (description: string) => z.string().regex(/^v[1-9][0-9]*$/).describe(description);
const issueIds = (description: string) => z.array(uuid()).min(1).max(20)
  .refine(ids => new Set(ids).size === ids.length, { message: 'An issue may appear once.' })
  .describe(description);
const requestText = (description: string) => z.string().min(1).max(8192).optional().describe(description);

// The fixed list of things in an assistant a draft may change and a lock may
// name. tools/list drops an enum this long, so the tool description lists it.
export const LEVERS = [
  'system_prompt', 'first_message', 'model_provider', 'model', 'voice_provider', 'voice',
  'transcriber_provider', 'transcriber', 'transcriber_language', 'temperature', 'reasoning_effort',
  'inline_tools', 'attached_tools', 'pinned_tools',
] as const;
// The levers that say which tools an assistant holds: a lock on one can only be unchanged.
const TOOL_LEVERS: readonly string[] = ['inline_tools', 'attached_tools', 'pinned_tools'];
const STEP_REPORT_FIELDS = [
  'appliedAssistantVersionId', 'revertedAssistantVersionId', 'appliedToolVersionId',
  'revertedToolVersionId', 'appliedExternallyAt', 'revertedExternallyAt',
] as const;

const improvementId = id('Improvement ID, from list_call_health_improvements.');

export const CreateImprovementInputSchema = z.strictObject({
  assistantId: id('The assistant to improve.'),
  issueIds: issueIds('Open issues of this assistant to fix, from list_call_health_issues (1–20).'),
  requestText: requestText('What you want, in words, such as "keep the greeting".'),
});

export const ListImprovementsInputSchema = z.strictObject({ assistantId: id('Assistant ID.') });

export const GetImprovementInputSchema = z.strictObject({
  id: improvementId,
  version: versionLabel('A version label, such as v2: returns only that version, in full. Omit for the improvement and its newest version.').optional(),
});

export const CreateImprovementVersionInputSchema = z.strictObject({
  id: improvementId,
  changeRequestReason: z.enum([
    'wrong_cause', 'different_lever', 'smaller_change', 'different_wording', 'keep_part', 'too_risky', 'not_allowed', 'preference',
  ]).optional().describe('Why the last draft was not right. Needs a drafted version to ask from.'),
  requestText: requestText('What should be different, in words. Answer the version\'s questions here too.'),
  parentVersion: versionLabel('The version to ask from, such as v1. Default: the newest drafted version.').optional(),
  issueIds: issueIds('The whole set of issues this version is about; it may add ones from mayAlsoFixIssueIds. Omit to keep the parent version\'s.').optional(),
});

export const ReportImprovementStepsInputSchema = z.strictObject({
  id: improvementId,
  version: versionLabel('The version the steps belong to, such as v1.'),
  steps: z.array(z.strictObject({
    id: id('Step ID, from the version\'s steps.'),
    appliedAssistantVersionId: id('assistantChange step done: the assistant version the save returned.').optional(),
    revertedAssistantVersionId: id('assistantChange step undone: the assistant version the undo returned.').optional(),
    appliedToolVersionId: id('toolChange or newTool step done: the tool version the save returned.').optional(),
    revertedToolVersionId: id('toolChange or newTool step undone: the tool version the undo returned.').optional(),
    appliedExternallyAt: dateTime('externalFix step done: when the work was done (RFC 3339).'),
    revertedExternallyAt: dateTime('externalFix step undone: when it was undone (RFC 3339).'),
  }).refine(entry => STEP_REPORT_FIELDS.filter(field => entry[field] !== undefined).length === 1, {
    message: `Give exactly one of ${STEP_REPORT_FIELDS.join(', ')}.`,
  })).min(1).max(50)
    .refine(steps => new Set(steps.map(step => step.id)).size === steps.length, { message: 'A step may appear once in a report.' })
    .describe('1–50 steps, each once, each with exactly one field besides id.'),
});

export const NoInputSchema = z.strictObject({});

export const CreateConfigurationLockInputSchema = z.strictObject({
  lockedLever: z.enum(LEVERS).optional().describe('The assistant setting the lock is about. Give this or lockedToolId.'),
  lockedToolId: id('A saved tool no draft may change. Give this or lockedLever.').optional(),
  lockOperator: z.enum(['unchanged', 'equals', 'one_of', 'contains_text']).describe(
    'unchanged: drafts may not change it. equals, one_of and contains_text compare it with lockValue. A tool and the three *_tools levers take unchanged only.'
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
  adviceText: z.string().min(1).max(4096).describe('The advice, in the user\'s own words (up to 4096 characters).'),
});

export const AttachConstraintInputSchema = z.strictObject({
  assistantId: id('The assistant the constraint applies to.'),
  configurationLockId: id('The lock to attach, from list_call_health_configuration_locks. Give this or writingAdviceId.').optional(),
  writingAdviceId: id('The advice to attach, from list_call_health_writing_advice. Give this or configurationLockId.').optional(),
}).superRefine((input, ctx) => {
  if ((input.configurationLockId === undefined) === (input.writingAdviceId === undefined)) ctx.addIssue({
    code: 'custom', path: ['configurationLockId'], message: 'Give exactly one of configurationLockId and writingAdviceId.',
  });
});

export const ListConstraintAttachmentsInputSchema = z.strictObject({
  assistantId: id('Only attachments for this assistant: the rules its drafts follow.').optional(),
  configurationLockId: id('Only attachments of this lock.').optional(),
  writingAdviceId: id('Only attachments of this advice.').optional(),
});

export const ByIdInputSchema = (description: string) => z.strictObject({ id: id(description) });
