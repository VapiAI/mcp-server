import { z } from 'zod';
import { validationIssues } from '../tools/validation.js';

// Hand-written against the API's own body schemas in VapiAI/vapi
// (apps/api/src/call-health/improvement/*BodySchema.ts, main at 0eaf84e3dd):
// these routes are absent from the public OpenAPI spec. Field names and limits
// follow the API, and the rules the API refines are checked here too, so a
// mistake is named before any request.
//
// tools/list advertises only the two small envelopes at the end of this file.
// The body schemas validate each write and are shown on demand by the guide
// (tools/call-health-improvement-guide.ts), so they never enter the catalogue.

const uuid = () => z.string().meta({ format: 'uuid' }).pipe(z.uuid());
const id = (description: string) => uuid().describe(description);
const dateTime = (description: string) => z.string().meta({ format: 'date-time' })
  .pipe(z.iso.datetime({ offset: true })).optional().describe(description);
const versionLabel = (description: string) => z.string().regex(/^v[1-9][0-9]*$/).describe(description);
const issueIds = (description: string) => z.array(uuid()).min(1).max(20)
  .refine(ids => new Set(ids).size === ids.length, { message: 'An issue may appear once.' })
  .describe(description);
const requestText = (description: string) => z.string().min(1).max(8192).optional().describe(description);

// The fixed list of things in an assistant a draft may change and a lock may name.
const LEVERS = [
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

const RequestImprovementBody = z.strictObject({
  assistantId: id('The assistant to improve.'),
  issueIds: issueIds('Open issues of this assistant to fix, from list_call_health_issues (1–20).'),
  requestText: requestText('What you want, in words, such as "keep the greeting".'),
});

const RequestImprovementVersionBody = z.strictObject({
  changeRequestReason: z.enum([
    'wrong_cause', 'different_lever', 'smaller_change', 'different_wording', 'keep_part', 'too_risky', 'not_allowed', 'preference',
  ]).optional().describe('Why the last draft was not right. Needs a drafted version to ask from.'),
  requestText: requestText('What should be different, in words. Answer the version\'s questions here too.'),
  parentVersion: versionLabel('The version to ask from, such as v1. Default: the newest drafted version.').optional(),
  issueIds: issueIds('The whole set of issues this version is about; it may add ones from mayAlsoFixIssueIds. Omit to keep the parent version\'s.').optional(),
});

const ReportStepsBody = z.strictObject({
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

const CreateConfigurationLockBody = z.strictObject({
  lockedLever: z.enum(LEVERS).optional().describe('The assistant setting the lock is about. Give this or lockedToolId.'),
  lockedToolId: id('A saved tool no draft may change. Give this or lockedLever.').optional(),
  lockOperator: z.enum(['unchanged', 'equals', 'one_of', 'contains_text']).describe(
    'unchanged: drafts may not change it. equals: it must be lockValue. one_of: it must be one of lockValue. contains_text: it must contain lockValue. ' +
    'A tool, inline_tools, attached_tools and pinned_tools take unchanged only: no tools are added or removed.'
  ),
  lockValue: z.union([z.string().min(1).max(8192), z.array(z.string().min(1).max(512)).min(1).max(50)]).optional()
    .describe('A list for one_of, text for equals and contains_text; leave out for unchanged.'),
}).superRefine((body, ctx) => {
  if ((body.lockedLever === undefined) === (body.lockedToolId === undefined)) ctx.addIssue({
    code: 'custom', path: ['lockedLever'], message: 'Give exactly one of lockedLever and lockedToolId.',
  });
  if (body.lockOperator !== 'unchanged' && (body.lockedToolId !== undefined || TOOL_LEVERS.includes(body.lockedLever ?? ''))) {
    ctx.addIssue({
      code: 'custom', path: ['lockOperator'],
      message: 'A lock on a tool, or on inline_tools, attached_tools or pinned_tools, can only be unchanged.',
    });
  }
  if ((body.lockOperator === 'unchanged') !== (body.lockValue === undefined)) ctx.addIssue({
    code: 'custom', path: ['lockValue'], message: 'Required for every operator except unchanged, where it must be left out.',
  });
  if (body.lockValue !== undefined && (body.lockOperator === 'one_of') !== Array.isArray(body.lockValue)) ctx.addIssue({
    code: 'custom', path: ['lockValue'], message: 'one_of takes a list of values; equals and contains_text take text.',
  });
});

const CreateWritingAdviceBody = z.strictObject({
  adviceText: z.string().min(1).max(4096).describe('The advice, in the user\'s own words (up to 4096 characters).'),
});

const AttachConstraintBody = z.strictObject({
  assistantId: id('The assistant the constraint applies to.'),
  configurationLockId: id('The lock to attach. Give this or writingAdviceId.').optional(),
  writingAdviceId: id('The advice to attach. Give this or configurationLockId.').optional(),
}).superRefine((body, ctx) => {
  if ((body.configurationLockId === undefined) === (body.writingAdviceId === undefined)) ctx.addIssue({
    code: 'custom', path: ['configurationLockId'], message: 'Give exactly one of configurationLockId and writingAdviceId.',
  });
});

type Need = 'required' | 'optional' | 'none';
export type WriteOperation = {
  method: 'POST' | 'PATCH' | 'DELETE';
  // Path below /call-health, with :id and :version where the arguments go.
  path: string;
  does: string;
  id: Need;
  version?: 'required';
  body?: z.ZodType<Record<string, unknown>>;
  // What the same operation does when `id` is given: another route and body.
  withId?: Omit<WriteOperation, 'id' | 'withId'>;
};

// One entry per write the API offers. The write tool, its validation and the
// guide all read this table, so an operation cannot be in one and not another.
export const WRITE_OPERATIONS = {
  request_improvement: {
    method: 'POST', path: '/improvement', id: 'optional', body: RequestImprovementBody,
    does: 'Starts an improvement for an assistant. Returns it with version v1 in state drafting.',
    withId: {
      method: 'POST', path: '/improvement/:id/versions', body: RequestImprovementVersionBody,
      does: 'Asks for another version, drafted from the newest drafted version unless parentVersion names another. Returns the new version in state drafting. For a rule every later draft must follow, create a lock or advice instead.',
    },
  },
  report_steps: {
    method: 'PATCH', path: '/improvement/:id/versions/:version', id: 'required', version: 'required', body: ReportStepsBody,
    does: 'Records steps of a version applied or undone, after you saved them with update_assistant, update_tool or create_tool. All entries are recorded or none, and repeating a report changes nothing. Returns the version in full.',
  },
  create_configuration_lock: {
    method: 'POST', path: '/configuration-lock', id: 'none', body: CreateConfigurationLockBody,
    does: 'Creates a configuration lock. It does nothing until attach_constraint puts it in force for an assistant.',
  },
  delete_configuration_lock: {
    method: 'DELETE', path: '/configuration-lock/:id', id: 'required',
    does: 'Deletes a configuration lock for good. Refused with a 409 while it is attached to any assistant: detach it everywhere first.',
  },
  create_writing_advice: {
    method: 'POST', path: '/writing-advice', id: 'none', body: CreateWritingAdviceBody,
    does: 'Creates a piece of writing advice. It does nothing until attach_constraint puts it in force for an assistant.',
  },
  delete_writing_advice: {
    method: 'DELETE', path: '/writing-advice/:id', id: 'required',
    does: 'Deletes a piece of writing advice for good. Refused with a 409 while it is attached to any assistant: detach it everywhere first.',
  },
  attach_constraint: {
    method: 'POST', path: '/constraint-attachment', id: 'none', body: AttachConstraintBody,
    does: 'Puts one lock or one piece of advice in force for one assistant: every draft requested afterwards follows it. Returns the attachment.',
  },
  detach_constraint: {
    method: 'DELETE', path: '/constraint-attachment/:id', id: 'required',
    does: 'Takes an attachment out of force; id is the attachment\'s, from resource constraint_attachments. The lock or advice itself stays.',
  },
} satisfies Record<string, WriteOperation>;

export type WriteOperationName = keyof typeof WRITE_OPERATIONS;
const operationNames = Object.keys(WRITE_OPERATIONS) as [WriteOperationName, ...WriteOperationName[]];

/** The route, method and body schema one call resolves to. */
export const writeRoute = (operation: WriteOperationName, hasId: boolean): Omit<WriteOperation, 'id' | 'withId'> => {
  const entry: WriteOperation = WRITE_OPERATIONS[operation];
  return hasId && entry.withId ? entry.withId : entry;
};

export const RESOURCES = ['guide', 'improvements', 'limits', 'configuration_locks', 'writing_advice', 'constraint_attachments'] as const;
type Resource = typeof RESOURCES[number];
type ReadField = 'id' | 'assistantId' | 'version' | 'configurationLockId' | 'writingAdviceId';
// The fields each resource takes besides `resource`, as read_vapi does for its modes.
const resourceFields: Record<Resource, readonly ReadField[]> = {
  guide: [],
  improvements: ['id', 'assistantId', 'version'],
  limits: [],
  configuration_locks: ['id'],
  writing_advice: ['id'],
  constraint_attachments: ['id', 'assistantId', 'configurationLockId', 'writingAdviceId'],
};

export const ReadImprovementsInputSchema = z.strictObject({
  resource: z.enum(RESOURCES).describe('What to read. guide explains the rest.'),
  id: id('One improvement, lock, advice or attachment. Omit to list.').optional(),
  assistantId: id('Lists this assistant\'s improvements, or the constraints in force for it.').optional(),
  version: versionLabel('With an improvement id: a version to read in full, such as v2.').optional(),
  configurationLockId: id('Only attachments of this lock.').optional(),
  writingAdviceId: id('Only attachments of this advice.').optional(),
}).superRefine((input, ctx) => {
  const { resource, ...fields } = input;
  const given = (Object.keys(fields) as ReadField[]).filter(field => fields[field] !== undefined);
  const refuse = (path: ReadField, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
  for (const field of given) {
    if (!resourceFields[resource].includes(field)) refuse(field, `Unsupported for ${resource}.`);
  }
  if (resource === 'improvements') {
    if ((input.id === undefined) === (input.assistantId === undefined)) {
      refuse('assistantId', 'Give assistantId to list an assistant\'s improvements, or id to read one; not both.');
    }
    if (input.version !== undefined && input.id === undefined) refuse('version', 'Give the improvement id with version.');
  }
  if (resource === 'constraint_attachments' && input.id !== undefined) {
    for (const field of given) if (field !== 'id') refuse(field, 'Unsupported with id; omit id to list.');
  }
});

export const WriteImprovementsInputSchema = z.strictObject({
  operation: z.enum(operationNames).describe('The write to run.'),
  id: id('What it acts on: the improvement, lock, advice or attachment.').optional(),
  version: versionLabel('report_steps: the version the steps belong to, such as v1.').optional(),
  body: z.looseObject({}).optional().describe('The operation\'s fields, as the guide lists them.'),
}).transform((input, ctx) => {
  const entry: WriteOperation = WRITE_OPERATIONS[input.operation];
  const route = writeRoute(input.operation, input.id !== undefined);
  const refuse = (path: 'id' | 'version' | 'body', message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
  if (entry.id === 'required' && input.id === undefined) refuse('id', `Required for ${input.operation}.`);
  if (entry.id === 'none' && input.id !== undefined) refuse('id', `Unsupported for ${input.operation}.`);
  if (route.version === 'required' && input.version === undefined) refuse('version', `Required for ${input.operation}.`);
  if (!route.version && input.version !== undefined) refuse('version', `Unsupported for ${input.operation}.`);
  if (!route.body) {
    if (input.body !== undefined) refuse('body', `Unsupported for ${input.operation}: it takes id only.`);
    return { ...input, body: undefined };
  }
  // Only another version takes no required field, so only it may omit the body.
  const parsed = route.body.safeParse(input.body ?? {});
  if (parsed.success) return { ...input, body: parsed.data };
  if (input.body === undefined) {
    refuse('body', `Required for ${input.operation}. read_call_health_improvements({"resource":"guide"}) lists its fields.`);
  } else {
    // Report each body issue the way every tool reports its own input: the
    // field's path below body, and the allowed values or the key to remove.
    for (const issue of validationIssues(parsed.error.issues, input.body, ['body'])) {
      ctx.addIssue({ code: 'custom', path: [issue.path], message: issue.message });
    }
  }
  return z.NEVER;
});
