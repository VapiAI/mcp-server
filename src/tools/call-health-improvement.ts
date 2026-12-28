import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { VapiClient } from '@vapi-ai/server-sdk';

import {
  CreateImprovementInputSchema,
  CreateImprovementVersionInputSchema,
  GetImprovementInputSchema,
  ListImprovementsInputSchema,
  NoInputSchema,
  ReportImprovementStepsInputSchema,
} from '../schemas/call-health-improvement.js';
import { creates, readOnly, updates } from './annotations.js';
import { segment } from './call-health-common.js';
import {
  IMPROVEMENT_RECOVERY,
  type Improvement,
  improvementOut,
  type ImprovementVersion,
  versionOut,
} from './call-health-improvement-common.js';
import { extendedApiRequest } from './extended-api.js';
import { createSuccessResponse } from './utils.js';
import { registerValidatedTool } from './validation.js';

// One tool per improvement route. A request starts a paid drafting run that
// counts against the organization's limits, and takes no idempotency key, so
// a lost answer is looked for in the list rather than retried.
const LIMITED = 'A 429 means a request limit is full and nothing was written: read get_call_health_improvement_limits and wait.';
const CONFIRM = "Counts against the organization's limits (get_call_health_improvement_limits): confirm with the user first.";

const improvementPath = (id: string) => `/call-health/improvement/${segment(id)}`;
const versionPath = (id: string, version: string) => `${improvementPath(id)}/versions/${segment(version)}`;

export const registerCallHealthImprovementTools = (server: McpServer, vapiClient: VapiClient) => {
  registerValidatedTool(
    server,
    'create_call_health_improvement',
    {
      description:
        'Asks Call Health to draft a fix for one or more open issues of an assistant, as ordered steps to apply. ' +
        'Returns the improvement with version v1 in state drafting. Drafting runs in the background: read it with get_call_health_improvement until the state changes. ' +
        `Configuration locks and writing advice attached to the assistant bind the draft. ${CONFIRM}`,
      inputSchema: CreateImprovementInputSchema,
      annotations: creates('Create Call Health Improvement'),
      // Each request starts a paid drafting run.
      _meta: { 'anthropic/requiresUserInteraction': true },
      recovery: data => ({
        ...IMPROVEMENT_RECOVERY,
        404: 'The organization does not use Call Health, or an issue named is not an issue of this assistant.',
        422: 'An issue named is not open, or is hidden while a deleted call is cleaned up (leave it out, or ask again later); or the assistant has no published version to draft against.',
        uncertain: `${LIMITED} Otherwise it may have been recorded: run list_call_health_improvements with assistantId ${data.assistantId} and look for it before asking again.`,
      }),
    },
    async (data) => createSuccessResponse(improvementOut(await extendedApiRequest<Improvement>(vapiClient, {
      method: 'POST', path: '/call-health/improvement', body: data, maxRetries: 0,
    })))
  );

  registerValidatedTool(
    server,
    'list_call_health_improvements',
    {
      description:
        "Lists an assistant's Call Health improvements (drafted fixes for its issues), newest first, each with its versions in brief: state, issues, request text and steps. " +
        'Use get_call_health_improvement for a version in full. Check this list after a request whose answer was lost, before asking again.',
      inputSchema: ListImprovementsInputSchema,
      annotations: readOnly('List Call Health Improvements'),
      recovery: IMPROVEMENT_RECOVERY,
    },
    async (data) => {
      const page = await extendedApiRequest<{ results: Improvement[] }>(vapiClient, {
        method: 'GET', path: `/call-health/assistant/${segment(data.assistantId)}/improvement`,
      });
      return createSuccessResponse({ results: page.results.map(improvementOut) });
    }
  );

  registerValidatedTool(
    server,
    'get_call_health_improvement',
    {
      description:
        'Gets a Call Health improvement with its newest version in full, or only the version named. While state is drafting, read it again later. ' +
        'A drafted version has rootCause, proposedFix, possibleRisk, questions and ordered steps: ' +
        "each is one update_assistant save (assistantChange), one update_tool save (toolChange), one create_tool (newTool), or work on the user's own system (externalFix). " +
        'Replace placeholders in angle brackets before saving, then call report_call_health_improvement_steps.',
      inputSchema: GetImprovementInputSchema,
      annotations: readOnly('Get Call Health Improvement'),
      recovery: { ...IMPROVEMENT_RECOVERY, 404: 'The organization does not use Call Health, or there is no improvement with this ID or no version with this label.' },
    },
    async (data) => {
      const readVersion = (label: string) =>
        extendedApiRequest<ImprovementVersion>(vapiClient, { method: 'GET', path: versionPath(data.id, label) });
      if (data.version) return createSuccessResponse({ version: versionOut(await readVersion(data.version)) });
      // Inside an improvement every version is in brief, so read the newest one in full too.
      const improvement = await extendedApiRequest<Improvement>(vapiClient, { method: 'GET', path: improvementPath(data.id) });
      const newest = improvement.versions.at(-1);
      return createSuccessResponse({
        improvement: improvementOut(improvement),
        ...(newest ? { version: versionOut(await readVersion(newest.version)) } : {}),
      });
    }
  );

  registerValidatedTool(
    server,
    'create_call_health_improvement_version',
    {
      description:
        'Asks for another draft of a Call Health improvement when the last one was not right, or to answer its questions. ' +
        'Give changeRequestReason, and say what should differ in requestText. Returns the new version in state drafting: read it with get_call_health_improvement. ' +
        `For a rule every later draft must follow, create a configuration lock or writing advice instead. ${CONFIRM}`,
      inputSchema: CreateImprovementVersionInputSchema,
      annotations: creates('Create Call Health Improvement Version'),
      // Each request starts a paid drafting run.
      _meta: { 'anthropic/requiresUserInteraction': true },
      recovery: data => ({
        ...IMPROVEMENT_RECOVERY,
        404: 'The organization does not use Call Health; there is no improvement with this ID or no version named by parentVersion; or an issue named is not an issue of this assistant.',
        409: 'The version named in parentVersion is still drafting or its drafting failed. Ask again without parentVersion to start fresh.',
        422: 'changeRequestReason needs a drafted version to ask from; an issue is not open, or is hidden while a deleted call is cleaned up; every carried issue is gone (name issueIds); or the assistant has no published version.',
        uncertain: `${LIMITED} Otherwise it may have been recorded: run get_call_health_improvement with id ${data.id} and check its versions before asking again.`,
      }),
    },
    async ({ id, ...body }) => createSuccessResponse(versionOut(await extendedApiRequest<ImprovementVersion>(vapiClient, {
      method: 'POST', path: `${improvementPath(id)}/versions`, body, maxRetries: 0,
    })))
  );

  registerValidatedTool(
    server,
    'report_call_health_improvement_steps',
    {
      description:
        'Records which steps of a Call Health improvement version were applied or undone, after you saved them with update_assistant, update_tool or create_tool. ' +
        "Call Health then compares calls before and after in the version's result. " +
        'Each entry names a step and the one field that fits it. All entries are recorded or none, and repeating a report changes nothing. Returns the version in full.',
      inputSchema: ReportImprovementStepsInputSchema,
      annotations: updates('Report Call Health Improvement Steps'),
      recovery: {
        ...IMPROVEMENT_RECOVERY,
        404: 'The organization does not use Call Health, or there is no improvement with this ID or no version with this label.',
        409: "An entry conflicts with what is recorded: the step was reported with a different id, an undo has no matching done, or the step's words were erased. Read the version with get_call_health_improvement and report again.",
        422: "An entry cannot be right: the step is not in this version, the field does not fit the step, the version id is not this assistant's or tool's or is not newer than the draft's base, a time is out of range, or the saved version still holds a placeholder.",
        uncertain: 'A retry with the same entries is safe.',
      },
    },
    async ({ id, version, steps }) => createSuccessResponse(versionOut(await extendedApiRequest<ImprovementVersion>(vapiClient, {
      method: 'PATCH', path: versionPath(id, version), body: { steps }, maxRetries: 0,
    })))
  );

  registerValidatedTool(
    server,
    'get_call_health_improvement_limits',
    {
      description:
        "Gets the organization's two limits on requesting Call Health improvement versions, and how much of each is used: versions drafting at once, and versions requested in a rolling 24 hours. " +
        'askedInLast24Hours.nextSlotAt says when the next slot frees, and is null while there is room. Check before requesting, and wait while a limit is full.',
      inputSchema: NoInputSchema,
      annotations: readOnly('Get Call Health Improvement Limits'),
      recovery: { ...IMPROVEMENT_RECOVERY, 404: 'The organization does not use Call Health.' },
    },
    async () => createSuccessResponse(await extendedApiRequest(vapiClient, { method: 'GET', path: '/call-health/improvement/limit' }))
  );
};
