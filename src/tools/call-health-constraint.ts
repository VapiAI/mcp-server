import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { VapiClient } from '@vapi-ai/server-sdk';

import {
  AttachConstraintInputSchema,
  ByIdInputSchema,
  CreateConfigurationLockInputSchema,
  CreateWritingAdviceInputSchema,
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

const LOCK = 'A configuration lock is a hard rule about one assistant setting or one saved tool, checked by code: a draft that breaks it is never shown.';
const ADVICE = 'Writing advice is guidance in the user\'s own words, such as "keep the greeting under two sentences", given to the model that writes each draft.';
const ATTACH = 'Neither does anything until attached to an assistant with attach_call_health_constraint.';
const notFound = (thing: string) => `The organization does not use Call Health, or there is no ${thing} with this ID.`;
const stillAttached = (thing: string) =>
  `The ${thing} is still attached to an assistant. Find its attachments with list_call_health_constraint_attachments, detach each with detach_call_health_constraint, then delete it.`;
const lostCreate = (list: string) => `The create may have been recorded: run ${list} and look for it before creating it again.`;

const get = (vapiClient: VapiClient, path: string) =>
  extendedApiRequest(vapiClient, { method: 'GET', path });
const remove = (vapiClient: VapiClient, path: string) =>
  extendedApiRequest(vapiClient, { method: 'DELETE', path, maxRetries: 0 });
const create = (vapiClient: VapiClient, path: string, body: unknown) =>
  extendedApiRequest(vapiClient, { method: 'POST', path, body, maxRetries: 0 });

export const registerCallHealthConstraintTools = (server: McpServer, vapiClient: VapiClient) => {
  registerValidatedTool(server, 'create_call_health_configuration_lock', {
    description:
      `Creates a configuration lock. ${LOCK} ${ATTACH} ` +
      'Give lockedLever (system_prompt, first_message, model_provider, model, voice_provider, voice, transcriber_provider, transcriber, transcriber_language, temperature, reasoning_effort, inline_tools, attached_tools, pinned_tools) or lockedToolId. ' +
      'lockOperator: unchanged (drafts may not change it), equals, one_of (lockValue is a list) or contains_text. A lock on a tool or on inline_tools, attached_tools or pinned_tools can only be unchanged; there it means no tools are added or removed. ' +
      'A lock cannot be edited: to change one, create another and delete the old one.',
    inputSchema: CreateConfigurationLockInputSchema,
    annotations: creates('Create Call Health Configuration Lock'),
    recovery: {
      ...IMPROVEMENT_RECOVERY,
      404: 'The organization does not use Call Health, or lockedToolId is not a tool of the organization.',
      uncertain: lostCreate('list_call_health_configuration_locks'),
    },
  }, async (data) => createSuccessResponse(await create(vapiClient, '/call-health/configuration-lock', data)));

  registerValidatedTool(server, 'list_call_health_configuration_locks', {
    description: `Lists the organization's configuration locks, each with attachedToAssistantIds. ${LOCK} Deleted locks are not listed.`,
    inputSchema: NoInputSchema,
    annotations: readOnly('List Call Health Configuration Locks'),
    recovery: { ...IMPROVEMENT_RECOVERY, 404: 'The organization does not use Call Health.' },
  }, async () => createSuccessResponse(await get(vapiClient, '/call-health/configuration-lock')));

  registerValidatedTool(server, 'get_call_health_configuration_lock', {
    description: 'Gets one configuration lock, with the assistants it is attached to.',
    inputSchema: ByIdInputSchema('Configuration lock ID.'),
    annotations: readOnly('Get Call Health Configuration Lock'),
    recovery: { ...IMPROVEMENT_RECOVERY, 404: notFound('lock') },
  }, async (data) => createSuccessResponse(await get(vapiClient, `/call-health/configuration-lock/${segment(data.id)}`)));

  registerValidatedTool(server, 'delete_call_health_configuration_lock', {
    description:
      'Permanently deletes a configuration lock; it cannot be restored. A lock still attached to any assistant is refused: detach it everywhere first. ' +
      'Drafts already written keep what they were written under. Confirm with the user first.',
    inputSchema: ByIdInputSchema('Configuration lock ID.'),
    annotations: deletes('Delete Call Health Configuration Lock'),
    recovery: { ...IMPROVEMENT_RECOVERY, 404: notFound('lock'), 409: stillAttached('lock'), uncertain: 'Run get_call_health_configuration_lock: a 404 means the delete applied.' },
  }, async (data) => createSuccessResponse(await remove(vapiClient, `/call-health/configuration-lock/${segment(data.id)}`)));

  registerValidatedTool(server, 'create_call_health_writing_advice', {
    description: `Creates writing advice. ${ADVICE} ${ATTACH} Advice cannot be edited: to change it, create new advice and delete the old.`,
    inputSchema: CreateWritingAdviceInputSchema,
    annotations: creates('Create Call Health Writing Advice'),
    recovery: { ...IMPROVEMENT_RECOVERY, 404: 'The organization does not use Call Health.', uncertain: lostCreate('list_call_health_writing_advice') },
  }, async (data) => createSuccessResponse(await create(vapiClient, '/call-health/writing-advice', data)));

  registerValidatedTool(server, 'list_call_health_writing_advice', {
    description: `Lists the organization's writing advice, each with attachedToAssistantIds. ${ADVICE} Deleted advice is not listed.`,
    inputSchema: NoInputSchema,
    annotations: readOnly('List Call Health Writing Advice'),
    recovery: { ...IMPROVEMENT_RECOVERY, 404: 'The organization does not use Call Health.' },
  }, async () => createSuccessResponse(await get(vapiClient, '/call-health/writing-advice')));

  registerValidatedTool(server, 'get_call_health_writing_advice', {
    description: 'Gets one piece of writing advice, with the assistants it is attached to.',
    inputSchema: ByIdInputSchema('Writing advice ID.'),
    annotations: readOnly('Get Call Health Writing Advice'),
    recovery: { ...IMPROVEMENT_RECOVERY, 404: notFound('advice') },
  }, async (data) => createSuccessResponse(await get(vapiClient, `/call-health/writing-advice/${segment(data.id)}`)));

  registerValidatedTool(server, 'delete_call_health_writing_advice', {
    description:
      'Permanently deletes a piece of writing advice; it cannot be restored. Advice still attached to any assistant is refused: detach it everywhere first. Confirm with the user first.',
    inputSchema: ByIdInputSchema('Writing advice ID.'),
    annotations: deletes('Delete Call Health Writing Advice'),
    recovery: { ...IMPROVEMENT_RECOVERY, 404: notFound('advice'), 409: stillAttached('advice'), uncertain: 'Run get_call_health_writing_advice: a 404 means the delete applied.' },
  }, async (data) => createSuccessResponse(await remove(vapiClient, `/call-health/writing-advice/${segment(data.id)}`)));

  registerValidatedTool(server, 'attach_call_health_constraint', {
    description:
      'Puts one configuration lock or one piece of writing advice in force for one assistant: every improvement draft asked for afterwards follows it. ' +
      'Give exactly one of configurationLockId and writingAdviceId. One constraint can be attached to many assistants.',
    inputSchema: AttachConstraintInputSchema,
    annotations: creates('Attach Call Health Constraint'),
    recovery: data => ({
      ...IMPROVEMENT_RECOVERY,
      404: 'The organization does not use Call Health, or the assistant, lock or advice was not found.',
      uncertain: `The attachment may have been recorded: run list_call_health_constraint_attachments with assistantId ${data.assistantId} before attaching again.`,
    }),
  }, async (data) => createSuccessResponse(await create(vapiClient, '/call-health/constraint-attachment', data)));

  registerValidatedTool(server, 'list_call_health_constraint_attachments', {
    description:
      'Lists attachments in force, each with its lock or advice in full. With assistantId, this is every rule drafts for that assistant follow. ' +
      'Narrow by configurationLockId or writingAdviceId to find where a constraint is attached. Detached attachments are not listed.',
    inputSchema: ListConstraintAttachmentsInputSchema,
    annotations: readOnly('List Call Health Constraint Attachments'),
    recovery: { ...IMPROVEMENT_RECOVERY, 404: 'The organization does not use Call Health.' },
  }, async (data) => createSuccessResponse(await extendedApiRequest(vapiClient, {
    method: 'GET', path: '/call-health/constraint-attachment', query: data,
  })));

  registerValidatedTool(server, 'get_call_health_constraint_attachment', {
    description: 'Gets one attachment, in force or not, with its lock or advice in full. detachedAt is null while it is in force.',
    inputSchema: ByIdInputSchema('Constraint attachment ID.'),
    annotations: readOnly('Get Call Health Constraint Attachment'),
    recovery: { ...IMPROVEMENT_RECOVERY, 404: notFound('attachment') },
  }, async (data) => createSuccessResponse(await get(vapiClient, `/call-health/constraint-attachment/${segment(data.id)}`)));

  registerValidatedTool(server, 'detach_call_health_constraint', {
    description:
      'Takes an attachment out of force: drafts asked for afterwards no longer follow its lock or advice. The lock or advice itself stays; attaching it again makes a new attachment. ' +
      'Returns the attachment with detachedAt. Confirm with the user first.',
    inputSchema: ByIdInputSchema('Constraint attachment ID, from list_call_health_constraint_attachments.'),
    annotations: updates('Detach Call Health Constraint'),
    recovery: {
      ...IMPROVEMENT_RECOVERY,
      404: 'The organization does not use Call Health, or there is no attachment in force with this ID: it may already be detached.',
      uncertain: 'Run get_call_health_constraint_attachment: a detachedAt means the detach applied.',
    },
  }, async (data) => createSuccessResponse(await remove(vapiClient, `/call-health/constraint-attachment/${segment(data.id)}`)));
};
