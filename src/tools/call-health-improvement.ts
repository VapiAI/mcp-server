import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { VapiClient } from '@vapi-ai/server-sdk';
import type { z } from 'zod';

import {
  ReadImprovementsInputSchema,
  WriteImprovementsInputSchema,
  writeRoute,
  type WriteOperationName,
} from '../schemas/call-health-improvement.js';
import { readOnly, writes } from './annotations.js';
import { segment } from './call-health-common.js';
import {
  IMPROVEMENT_RECOVERY,
  type Improvement,
  improvementOut,
  type ImprovementVersion,
  versionOut,
} from './call-health-improvement-common.js';
import { improvementGuide } from './call-health-improvement-guide.js';
import { extendedApiRequest } from './extended-api.js';
import { createSuccessResponse, type ToolRecovery } from './utils.js';
import { registerValidatedTool } from './validation.js';

// Two tools reach every improvement and constraint route: one reads, one
// writes. The write takes an operation and the API's own request body, and
// the read serves a guide with each operation's fields on demand, so
// tools/list stays small for the connections that never use improvements.

const GUIDE = 'read_call_health_improvements({"resource":"guide"})';
const LISTS = {
  limits: '/call-health/improvement/limit',
  configuration_locks: '/call-health/configuration-lock',
  writing_advice: '/call-health/writing-advice',
  constraint_attachments: '/call-health/constraint-attachment',
};

type WriteInput = z.output<typeof WriteImprovementsInputSchema>;

const LIMITED = 'A 429 means a request limit is full and nothing was written: read resource limits and wait.';
const stillAttached = 'It is still attached to an assistant. Find its attachments with resource constraint_attachments, run detach_constraint on each, then delete it.';
const lostCreate = (resource: string) => `It may have been created: read resource ${resource} and look for it before creating it again.`;

// Recovery text for the statuses an operation gives its own meaning to.
const writeRecovery = ({ operation, id, body }: WriteInput): ToolRecovery => {
  const recovery: Record<WriteOperationName, ToolRecovery> = {
    request_improvement: id
      ? {
          404: 'The organization does not use Call Health; there is no improvement with this ID or no version named by parentVersion; or an issue named is not an issue of this assistant.',
          409: 'The version named in parentVersion is still drafting or its drafting failed. Ask again without parentVersion to start fresh.',
          422: 'changeRequestReason needs a drafted version to ask from; an issue is not open, or is hidden while a deleted call is cleaned up; every carried issue is gone (name issueIds); or the assistant has no published version.',
          uncertain: `${LIMITED} Otherwise it may have been recorded: read resource improvements with id ${id} and check its versions before asking again.`,
        }
      : {
          404: 'The organization does not use Call Health, or an issue named is not an issue of this assistant.',
          422: 'An issue named is not open, or is hidden while a deleted call is cleaned up (leave it out, or ask again later); or the assistant has no published version to draft against.',
          uncertain: `${LIMITED} Otherwise it may have been recorded: read resource improvements with assistantId ${String(body?.assistantId)} and look for it before asking again.`,
        },
    report_steps: {
      404: 'The organization does not use Call Health, or there is no improvement with this ID or no version with this label.',
      409: 'An entry conflicts with what is recorded: the step was reported with a different id, an undo has no matching done, or the step\'s words were erased. Read the version and report again.',
      422: 'An entry cannot be right: the step is not in this version, the field does not fit the step, the version id is not this assistant\'s or tool\'s or is not newer than the draft\'s base, a time is out of range, or the saved version still holds a placeholder.',
      uncertain: 'A retry with the same entries is safe.',
    },
    create_configuration_lock: {
      404: 'The organization does not use Call Health, or lockedToolId is not a tool of the organization.',
      uncertain: lostCreate('configuration_locks'),
    },
    delete_configuration_lock: { 409: stillAttached, uncertain: 'Read the lock by id: a 404 means the delete applied.' },
    create_writing_advice: { uncertain: lostCreate('writing_advice') },
    delete_writing_advice: { 409: stillAttached, uncertain: 'Read the advice by id: a 404 means the delete applied.' },
    attach_constraint: {
      404: 'The organization does not use Call Health, or the assistant, lock or advice was not found.',
      uncertain: `It may have been attached: read resource constraint_attachments with assistantId ${String(body?.assistantId)} before attaching again.`,
    },
    detach_constraint: {
      404: 'The organization does not use Call Health, or there is no attachment in force with this ID: it may already be detached.',
      uncertain: 'Read the attachment by id: a detachedAt means the detach applied.',
    },
  };
  return { ...IMPROVEMENT_RECOVERY, ...recovery[operation] };
};

export const registerCallHealthImprovementTools = (server: McpServer, vapiClient: VapiClient) => {
  registerValidatedTool(
    server,
    'read_call_health_improvements',
    {
      description:
        "Reads Call Health improvements (drafted fixes for an assistant's issues) and the constraints every draft follows: configuration locks, writing advice and their attachments. " +
        'Start with resource guide: it explains them and lists the fields of every write. ' +
        'Pass id for one item, or omit it to list.',
      inputSchema: ReadImprovementsInputSchema,
      annotations: readOnly('Read Call Health Improvements'),
      recovery: IMPROVEMENT_RECOVERY,
    },
    async ({ resource, id, version, ...filters }) => {
      if (resource === 'guide') return createSuccessResponse(improvementGuide());
      const get = <T>(path: string, query?: Record<string, string | undefined>) =>
        extendedApiRequest<T>(vapiClient, { method: 'GET', path, ...(query ? { query } : {}) });
      if (resource !== 'improvements') {
        return createSuccessResponse(id ? await get(`${LISTS[resource]}/${segment(id)}`) : await get(LISTS[resource], filters));
      }
      if (!id) {
        const page = await get<{ results: Improvement[] }>(`/call-health/assistant/${segment(filters.assistantId!)}/improvement`);
        return createSuccessResponse({ results: page.results.map(improvementOut) });
      }
      const path = `/call-health/improvement/${segment(id)}`;
      return createSuccessResponse(version
        ? versionOut(await get<ImprovementVersion>(`${path}/versions/${segment(version)}`))
        : improvementOut(await get<Improvement>(path)));
    }
  );

  registerValidatedTool(
    server,
    'write_call_health_improvements',
    {
      description:
        'Runs one Call Health improvement write: request a drafted fix or another version of one, report steps applied or undone, create or delete a configuration lock or writing advice, attach one to an assistant, or detach it. ' +
        `First read ${GUIDE} for each operation's body fields. ` +
        "A request starts a drafting run that counts against the organization's limits, and deletes are permanent: confirm with the user first.",
      inputSchema: WriteImprovementsInputSchema,
      annotations: writes('Write Call Health Improvements'),
      // A request starts a paid drafting run, and it shares this tool with the other writes.
      _meta: { 'anthropic/requiresUserInteraction': true },
      recovery: writeRecovery,
    },
    async ({ operation, id, version, body }) => {
      const route = writeRoute(operation, id !== undefined);
      const path = route.path.replace(':id', segment(id ?? '')).replace(':version', segment(version ?? ''));
      // Every write is sent once: none of these routes takes an idempotency key.
      const answer = await extendedApiRequest<unknown>(vapiClient, {
        method: route.method, path: `/call-health${path}`, ...(body ? { body } : {}), maxRetries: 0,
      });
      if (operation === 'report_steps' || (operation === 'request_improvement' && id)) {
        return createSuccessResponse(versionOut(answer as ImprovementVersion));
      }
      return createSuccessResponse(operation === 'request_improvement' ? improvementOut(answer as Improvement) : answer);
    }
  );
};
