import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { VapiClient } from '@vapi-ai/server-sdk';

import {
  GetImprovementInputSchema,
  ListImprovementsInputSchema,
  NoInputSchema,
  ReportImprovementStepsInputSchema,
  RequestImprovementInputSchema,
  RequestImprovementVersionInputSchema,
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

// The two asks start paid drafting runs that count against the organization's
// limits, and neither takes an idempotency key, so a lost answer is checked
// for in the list rather than retried.
const LIMITED = 'A 429 means the organization is at a limit and nothing was written: read get_call_health_improvement_limits and wait.';
const DRAFTS_IN_BACKGROUND = 'Drafting runs in the background: read the version with get_call_health_improvement until its state is no longer drafting.';

const improvementPath = (id: string) => `/call-health/improvement/${segment(id)}`;
const versionPath = (id: string, version: string) => `${improvementPath(id)}/versions/${segment(version)}`;

export const registerCallHealthImprovementTools = (server: McpServer, vapiClient: VapiClient) => {
  registerValidatedTool(
    server,
    'request_call_health_improvement',
    {
      description:
        'Asks Call Health to draft a fix for one or more open issues of an assistant (issue IDs from list_call_health_issues). ' +
        'The draft explains why the issues happen, what to change and what may get worse, as ordered steps to apply. ' +
        `Returns the improvement with version v1 in state drafting. ${DRAFTS_IN_BACKGROUND} ` +
        'Configuration locks and writing advice attached to the assistant bind every draft asked for afterwards. ' +
        'Each ask counts against the organization\'s limits (get_call_health_improvement_limits). Confirm with the user first.',
      inputSchema: RequestImprovementInputSchema,
      annotations: creates('Request Call Health Improvement'),
      _meta: { 'anthropic/requiresUserInteraction': true },
      recovery: data => ({
        ...IMPROVEMENT_RECOVERY,
        404: 'The organization does not use Call Health, or an issue named is not an issue of this assistant.',
        422: 'An issue named is not open or is hidden while a deleted call is cleaned up (leave it out, or ask again later), or the assistant has no published version to draft against.',
        uncertain: `${LIMITED} Otherwise the ask may have been recorded: run list_call_health_improvements with assistantId ${data.assistantId} and look for it before asking again.`,
      }),
    },
    async (data) => {
      const improvement = await extendedApiRequest<Improvement>(vapiClient, {
        method: 'POST', path: '/call-health/improvement', body: data, maxRetries: 0,
      });
      return createSuccessResponse(improvementOut(improvement));
    }
  );

  registerValidatedTool(
    server,
    'list_call_health_improvements',
    {
      description:
        "Lists an assistant's improvements, newest first, each with its versions in brief: state, issueIds, requestText, steps and createdAt. " +
        'Fields only a full read works out (draftingStage, issues, candidateAssistantConfiguration, result) are null here: use get_call_health_improvement. ' +
        'Read this after an ask whose answer was lost, before asking again.',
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
        'Gets an improvement. Without version: the improvement with every version in brief, and its newest version in full. With version (v1, v2, ...): that version in full only. ' +
        'While state is drafting, draftingStage says where the run is: read again later. ' +
        'A drafted version holds title, rootCause, proposedFix, possibleRisk, questions for the user, evidence, and steps in the order to do them. ' +
        'Each step is exactly one of: assistantChange (one update_assistant save), toolChange (one update_tool save), newTool (create_tool), or externalFix (work on the user\'s own system). ' +
        'Words in angle brackets are placeholders listed on the step: put the real value in before saving. ' +
        'After saving, report the step with report_call_health_improvement_steps; result then compares calls before and after.',
      inputSchema: GetImprovementInputSchema,
      annotations: readOnly('Get Call Health Improvement'),
      recovery: { ...IMPROVEMENT_RECOVERY, 404: 'The organization does not use Call Health, or there is no improvement with this ID or no version with this label.' },
    },
    async (data) => {
      if (data.version) {
        const version = await extendedApiRequest<ImprovementVersion>(vapiClient, { method: 'GET', path: versionPath(data.id, data.version) });
        return createSuccessResponse({ version: versionOut(version) });
      }
      const improvement = await extendedApiRequest<Improvement>(vapiClient, { method: 'GET', path: improvementPath(data.id) });
      const newest = improvement.versions.at(-1);
      const version = newest
        ? await extendedApiRequest<ImprovementVersion>(vapiClient, { method: 'GET', path: versionPath(data.id, newest.version) })
        : undefined;
      return createSuccessResponse({ improvement: improvementOut(improvement), ...(version ? { version: versionOut(version) } : {}) });
    }
  );

  registerValidatedTool(
    server,
    'request_call_health_improvement_version',
    {
      description:
        'Asks for another version of an improvement, drafted from the newest drafted version unless parentVersion names another. ' +
        'Give changeRequestReason and, in requestText, what should be different; answer the version\'s questions here too. ' +
        'issueIds replaces the set of issues (it may add ones from mayAlsoFixIssueIds); omit it to keep the parent\'s. ' +
        'For a rule every later draft must follow, such as "never change the model", create a configuration lock or writing advice and attach it instead. ' +
        `Returns the new version in state drafting. ${DRAFTS_IN_BACKGROUND} Counts against the organization's limits. Confirm with the user first.`,
      inputSchema: RequestImprovementVersionInputSchema,
      annotations: creates('Request Call Health Improvement Version'),
      _meta: { 'anthropic/requiresUserInteraction': true },
      recovery: data => ({
        ...IMPROVEMENT_RECOVERY,
        404: 'The organization does not use Call Health; there is no improvement with this ID or no version named by parentVersion; or an issue named is not an issue of this assistant.',
        409: 'The version named in parentVersion is still drafting or its drafting failed. Ask again without parentVersion to start fresh.',
        422: 'changeRequestReason needs a drafted version to ask from; an issue is not open or is hidden while a deleted call is cleaned up; every carried issue is gone (name issueIds); or the assistant has no published version.',
        uncertain: `${LIMITED} Otherwise the ask may have been recorded: run get_call_health_improvement with id ${data.id} and check its versions before asking again.`,
      }),
    },
    async ({ id, ...body }) => {
      const version = await extendedApiRequest<ImprovementVersion>(vapiClient, {
        method: 'POST', path: `${improvementPath(id)}/versions`, body, maxRetries: 0,
      });
      return createSuccessResponse(versionOut(version));
    }
  );

  registerValidatedTool(
    server,
    'report_call_health_improvement_steps',
    {
      description:
        'Records that steps of a version were applied, or undone, after you saved them with the assistant and tool tools. Returns the version in full. ' +
        'Each entry names a step id and exactly one field: an assistantChange step takes appliedAssistantVersionId (or revertedAssistantVersionId), ' +
        'a toolChange or newTool step takes appliedToolVersionId (or revertedToolVersionId), an externalFix step takes appliedExternallyAt (or revertedExternallyAt). ' +
        'All entries are recorded or none. Sending what is already recorded changes nothing, so a retry is safe.',
      inputSchema: ReportImprovementStepsInputSchema,
      annotations: updates('Report Call Health Improvement Steps'),
      recovery: {
        ...IMPROVEMENT_RECOVERY,
        404: 'The organization does not use Call Health, or there is no improvement with this ID or no version with this label.',
        409: 'An entry conflicts with what is recorded: the step was reported with a different id, an undo has no matching done, or the step\'s words were erased. Read the version with get_call_health_improvement and report again.',
        422: 'An entry cannot be right: the step is not in this version, the field does not fit the step, the version id is not this assistant\'s or tool\'s or not newer than the draft\'s base, a time is out of range, or the saved version still holds a placeholder.',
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
        "Gets the organization's two limits on asking for improvement versions and how much of each is used: versions drafting at once, and versions asked for in the last 24 hours (a rolling window). " +
        'askedInLast24Hours.nextSlotAt says when the next slot frees, and is null while there is room. Read this before asking, and wait while a limit is full.',
      inputSchema: NoInputSchema,
      annotations: readOnly('Get Call Health Improvement Limits'),
      recovery: { ...IMPROVEMENT_RECOVERY, 404: 'The organization does not use Call Health.' },
    },
    async () => createSuccessResponse(await extendedApiRequest(vapiClient, { method: 'GET', path: '/call-health/improvement/limit' }))
  );
};
