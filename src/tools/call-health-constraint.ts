import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { VapiClient } from '@vapi-ai/server-sdk';

import {
  AttachConstraintInputSchema,
  ByIdInputSchema,
  CreateConfigurationLockInputSchema,
  CreateWritingAdviceInputSchema,
  LEVERS,
  ListConstraintAttachmentsInputSchema,
  NoInputSchema,
} from '../schemas/call-health-improvement.js';
import { creates, deletes, readOnly, updates } from './annotations.js';
import { segment } from './call-health-common.js';
import { IMPROVEMENT_RECOVERY } from './call-health-improvement-common.js';
import { extendedApiRequest } from './extended-api.js';
import { createSuccessResponse } from './utils.js';
import { registerValidatedTool } from './validation.js';

// Constraints say what a Call Health improvement draft may do. A configuration
// lock is a hard rule checked by code; writing advice is words given to the
// model that writes the draft. Neither does anything until attached to an
// assistant. The API offers create, read and delete for each, and no update.

const LOCKS = '/call-health/configuration-lock';
const ADVICE = '/call-health/writing-advice';
const ATTACHMENTS = '/call-health/constraint-attachment';

const NOT_ENROLLED = 'The organization does not use Call Health.';
const notFound = (thing: string) => `The organization does not use Call Health, or there is no ${thing} with this ID.`;
const stillAttached = (thing: string) =>
  `The ${thing} is still attached to an assistant. Find its attachments with list_call_health_constraint_attachments, detach each with detach_call_health_constraint, then delete it.`;
const lostCreate = (list: string) => `It may have been created: run ${list} and look for it before creating it again.`;
const DELETE_FIRST = 'A constraint still attached to an assistant is refused: find its attachments with list_call_health_constraint_attachments and detach each first. Confirm with the user first.';

const get = (vapiClient: VapiClient, path: string) => extendedApiRequest(vapiClient, { method: 'GET', path });
// No constraint route takes an idempotency key, so every write is sent once.
const create = (vapiClient: VapiClient, path: string, body: unknown) =>
  extendedApiRequest(vapiClient, { method: 'POST', path, body, maxRetries: 0 });
const remove = (vapiClient: VapiClient, path: string) =>
  extendedApiRequest(vapiClient, { method: 'DELETE', path, maxRetries: 0 });

export const registerCallHealthConstraintTools = (server: McpServer, vapiClient: VapiClient) => {
  registerValidatedTool(server, 'create_call_health_configuration_lock', {
    description:
      'Creates a configuration lock: a hard rule no Call Health improvement draft may break, about one assistant setting or one saved tool. ' +
      `lockedLever is one of ${LEVERS.join(', ')}. ` +
      'It does nothing until attach_call_health_constraint puts it in force for an assistant. A lock cannot be edited.',
    inputSchema: CreateConfigurationLockInputSchema,
    annotations: creates('Create Call Health Configuration Lock'),
    recovery: {
      ...IMPROVEMENT_RECOVERY,
      404: 'The organization does not use Call Health, or lockedToolId is not a tool of the organization.',
      uncertain: lostCreate('list_call_health_configuration_locks'),
    },
  }, async (data) => createSuccessResponse(await create(vapiClient, LOCKS, data)));

  registerValidatedTool(server, 'list_call_health_configuration_locks', {
    description:
      "Lists the organization's configuration locks: hard rules no Call Health improvement draft may break, each about one assistant setting or saved tool. " +
      'Each has attachedToAssistantIds, the assistants it is in force for.',
    inputSchema: NoInputSchema,
    annotations: readOnly('List Call Health Configuration Locks'),
    recovery: { ...IMPROVEMENT_RECOVERY, 404: NOT_ENROLLED },
  }, async () => createSuccessResponse(await get(vapiClient, LOCKS)));

  registerValidatedTool(server, 'get_call_health_configuration_lock', {
    description: 'Gets one configuration lock (a hard rule for Call Health improvement drafts), with the assistants it is attached to.',
    inputSchema: ByIdInputSchema('Configuration lock ID, from list_call_health_configuration_locks.'),
    annotations: readOnly('Get Call Health Configuration Lock'),
    recovery: { ...IMPROVEMENT_RECOVERY, 404: notFound('lock') },
  }, async (data) => createSuccessResponse(await get(vapiClient, `${LOCKS}/${segment(data.id)}`)));

  registerValidatedTool(server, 'delete_call_health_configuration_lock', {
    description: `Permanently deletes a configuration lock; it cannot be restored. ${DELETE_FIRST}`,
    inputSchema: ByIdInputSchema('Configuration lock ID, from list_call_health_configuration_locks.'),
    annotations: deletes('Delete Call Health Configuration Lock'),
    recovery: {
      ...IMPROVEMENT_RECOVERY, 404: notFound('lock'), 409: stillAttached('lock'),
      uncertain: 'Run get_call_health_configuration_lock: a 404 means the delete applied.',
    },
  }, async (data) => createSuccessResponse(await remove(vapiClient, `${LOCKS}/${segment(data.id)}`)));

  registerValidatedTool(server, 'create_call_health_writing_advice', {
    description:
      'Creates writing advice: guidance in the user\'s own words, such as "keep the greeting under two sentences", given to the model that writes each Call Health improvement draft. ' +
      'It does nothing until attach_call_health_constraint puts it in force for an assistant. Advice cannot be edited: create new advice and delete the old.',
    inputSchema: CreateWritingAdviceInputSchema,
    annotations: creates('Create Call Health Writing Advice'),
    recovery: { ...IMPROVEMENT_RECOVERY, 404: NOT_ENROLLED, uncertain: lostCreate('list_call_health_writing_advice') },
  }, async (data) => createSuccessResponse(await create(vapiClient, ADVICE, data)));

  registerValidatedTool(server, 'list_call_health_writing_advice', {
    description:
      "Lists the organization's writing advice: guidance in words given to the model that writes Call Health improvement drafts. " +
      'Each has attachedToAssistantIds, the assistants it is in force for.',
    inputSchema: NoInputSchema,
    annotations: readOnly('List Call Health Writing Advice'),
    recovery: { ...IMPROVEMENT_RECOVERY, 404: NOT_ENROLLED },
  }, async () => createSuccessResponse(await get(vapiClient, ADVICE)));

  registerValidatedTool(server, 'get_call_health_writing_advice', {
    description: 'Gets one piece of writing advice (guidance for Call Health improvement drafts), with the assistants it is attached to.',
    inputSchema: ByIdInputSchema('Writing advice ID, from list_call_health_writing_advice.'),
    annotations: readOnly('Get Call Health Writing Advice'),
    recovery: { ...IMPROVEMENT_RECOVERY, 404: notFound('advice') },
  }, async (data) => createSuccessResponse(await get(vapiClient, `${ADVICE}/${segment(data.id)}`)));

  registerValidatedTool(server, 'delete_call_health_writing_advice', {
    description: `Permanently deletes a piece of writing advice; it cannot be restored. ${DELETE_FIRST}`,
    inputSchema: ByIdInputSchema('Writing advice ID, from list_call_health_writing_advice.'),
    annotations: deletes('Delete Call Health Writing Advice'),
    recovery: {
      ...IMPROVEMENT_RECOVERY, 404: notFound('advice'), 409: stillAttached('advice'),
      uncertain: 'Run get_call_health_writing_advice: a 404 means the delete applied.',
    },
  }, async (data) => createSuccessResponse(await remove(vapiClient, `${ADVICE}/${segment(data.id)}`)));

  registerValidatedTool(server, 'attach_call_health_constraint', {
    description:
      'Puts one configuration lock or one piece of writing advice in force for one assistant: every Call Health improvement draft requested afterwards follows it. ' +
      'Give exactly one of configurationLockId and writingAdviceId. The same lock or advice can be attached to many assistants.',
    inputSchema: AttachConstraintInputSchema,
    annotations: creates('Attach Call Health Constraint'),
    recovery: data => ({
      ...IMPROVEMENT_RECOVERY,
      404: 'The organization does not use Call Health, or the assistant, lock or advice was not found.',
      uncertain: `It may have been attached: run list_call_health_constraint_attachments with assistantId ${data.assistantId} before attaching again.`,
    }),
  }, async (data) => createSuccessResponse(await create(vapiClient, ATTACHMENTS, data)));

  registerValidatedTool(server, 'list_call_health_constraint_attachments', {
    description:
      'Lists the constraint attachments in force, each with its configuration lock or writing advice in full. ' +
      'With assistantId, this is every rule that Call Health improvement drafts for the assistant follow. Narrow by configurationLockId or writingAdviceId to find where one is attached.',
    inputSchema: ListConstraintAttachmentsInputSchema,
    annotations: readOnly('List Call Health Constraint Attachments'),
    recovery: { ...IMPROVEMENT_RECOVERY, 404: NOT_ENROLLED },
  }, async (data) => createSuccessResponse(await extendedApiRequest(vapiClient, { method: 'GET', path: ATTACHMENTS, query: data })));

  registerValidatedTool(server, 'get_call_health_constraint_attachment', {
    description: 'Gets one constraint attachment, in force or detached, with its configuration lock or writing advice in full. detachedAt is null while it is in force.',
    inputSchema: ByIdInputSchema('Constraint attachment ID, from list_call_health_constraint_attachments.'),
    annotations: readOnly('Get Call Health Constraint Attachment'),
    recovery: { ...IMPROVEMENT_RECOVERY, 404: notFound('attachment') },
  }, async (data) => createSuccessResponse(await get(vapiClient, `${ATTACHMENTS}/${segment(data.id)}`)));

  registerValidatedTool(server, 'detach_call_health_constraint', {
    description:
      'Takes a constraint attachment out of force: Call Health improvement drafts requested afterwards no longer follow its lock or advice. ' +
      'The lock or advice itself is kept and can be attached again. Confirm with the user first.',
    inputSchema: ByIdInputSchema('Constraint attachment ID, from list_call_health_constraint_attachments.'),
    annotations: updates('Detach Call Health Constraint'),
    recovery: {
      ...IMPROVEMENT_RECOVERY,
      404: 'The organization does not use Call Health, or there is no attachment in force with this ID: it may already be detached.',
      uncertain: 'Run get_call_health_constraint_attachment: a detachedAt means the detach applied.',
    },
  }, async (data) => createSuccessResponse(await remove(vapiClient, `${ATTACHMENTS}/${segment(data.id)}`)));
};
