import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { VapiClient, VapiError } from '@vapi-ai/server-sdk';

import {
  CreateAssistantSkillInputSchema,
  GetAssistantSkillInputSchema,
  ListAssistantSkillsInputSchema,
  UpdateAssistantSkillInputSchema,
} from '../schemas/skill.js';
import { containsRedactionMarker, ReplacementCredentialsRequiredError } from '../utils/credential-redaction.js';
import { creates, readOnly, updates } from './annotations.js';
import { pagedResponse, segment } from './call-health-common.js';
import { extendedApiRequest } from './extended-api.js';
import { createToolHandler, prepareWrite, type ToolRecovery } from './utils.js';
import { registerValidatedTool } from './validation.js';

// Assistant skills: instructions a saved assistant loads during a call. Not
// the coding-agent guides that read_vapi's search_skills and load_skill serve.

type ApiSkill = {
  id: string; name: string; description: string; content: string;
  toolNames?: string[] | null; metadata?: Record<string, unknown> | null;
  latestVersion?: string | null; createdAt: string; updatedAt: string;
};
type SkillPage = {
  results: ApiSkill[];
  metadata: { itemsPerPage: number; totalItems: number; currentPage: number; totalPages?: number; hasNextPage?: boolean };
};
type SkillRef = { skillId: string; version: string };

const DEFAULT_PAGE_SIZE = 50;

const SKILLS_FORBIDDEN =
  'Skills are in private beta, by invite only: the organization needs access (https://docs.vapi.ai/assistants/skills#private-beta-access), ' +
  'or the credential lacks permission for this change.';
const NOT_FOUND = 'No skill with this ID in the organization. Find skill IDs with list_assistant_skills.';

const READ_RECOVERY: ToolRecovery = { 404: NOT_FOUND };
const LIST_RECOVERY: ToolRecovery = { 404: 'No assistant with this ID in the organization. Check the ID with list_assistants.' };
const CREATE_RECOVERY: ToolRecovery = {
  403: SKILLS_FORBIDDEN,
  409: 'Another skill in the organization has this name. Choose another name, or change that skill with update_assistant_skill.',
  uncertain: 'The skill may have been created. Look for its name with list_assistant_skills before retrying.',
};
const UPDATE_RECOVERY: ToolRecovery = {
  403: SKILLS_FORBIDDEN,
  404: NOT_FOUND,
  409: 'Another skill in the organization has this name, or another write to this skill is in progress. Choose another name, or retry shortly.',
  uncertain: 'The change may have been saved. Check the skill with get_assistant_skill before retrying.',
};

const skillSummary = (skill: ApiSkill) => ({
  id: skill.id,
  name: skill.name,
  description: skill.description,
  toolNames: skill.toolNames ?? [],
  latestVersion: skill.latestVersion ?? null,
  createdAt: skill.createdAt,
  updatedAt: skill.updatedAt,
});

// A write's result: the stored skill without echoing back the instructions.
const writeResult = (skill: ApiSkill, importNotes?: string[]) => ({
  ...skillSummary(skill),
  ...(skill.metadata ? { metadata: skill.metadata } : {}),
  contentLength: skill.content?.length ?? 0,
  ...(importNotes?.length ? { importNotes } : {}),
});

function checkedSkillWrite<T>(body: T): T {
  if (containsRedactionMarker(body)) {
    throw new ReplacementCredentialsRequiredError(
      'Redacted display values cannot be saved. Supply the real values, or leave those fields out.'
    );
  }
  return body;
}

const isNotFound = (error: unknown) => error instanceof VapiError && error.statusCode === 404;

const getSkill = (vapiClient: VapiClient, id: string) =>
  extendedApiRequest<ApiSkill>(vapiClient, { method: 'GET', path: `/skill/${segment(id)}` });

// The skills an assistant can load: pinned versions first, then the skills
// that follow their latest version. A pin wins over the same skill in skillIds.
export function attachedSkills(model: { skillIds?: unknown; skillRefs?: unknown } | undefined): SkillRef[] {
  const refs = Array.isArray(model?.skillRefs) ? model.skillRefs as SkillRef[] : [];
  const pinned = new Set(refs.map(ref => ref.skillId));
  const ids = Array.isArray(model?.skillIds) ? model.skillIds as string[] : [];
  return [
    ...refs.map(ref => ({ skillId: ref.skillId, version: ref.version })),
    ...[...new Set(ids)].filter(id => !pinned.has(id)).map(skillId => ({ skillId, version: 'latest' })),
  ];
}

export const registerSkillTools = (server: McpServer, vapiClient: VapiClient) => {
  registerValidatedTool(
    server,
    'list_assistant_skills',
    {
      description:
        "Lists the organization's assistant skills: instructions a saved assistant loads during a call when the conversation needs them. " +
        'Pass assistantId to list only the skills attached to that assistant, with the version each uses. ' +
        'Returns summaries; get_assistant_skill returns a skill\'s instructions. ' +
        'These are Vapi assistant skills, not the coding-agent guides read_vapi serves.',
      inputSchema: ListAssistantSkillsInputSchema,
      annotations: readOnly('List Assistant Skills'),
      recovery: LIST_RECOVERY,
    },
    async (data) => {
      if (data.assistantId) {
        const assistant = await vapiClient.assistants.get({ id: data.assistantId });
        const refs = attachedSkills(assistant?.model as { skillIds?: unknown; skillRefs?: unknown } | undefined);
        const results = await Promise.all(refs.map(async ({ skillId, version }) => {
          try {
            return { ...skillSummary(await getSkill(vapiClient, skillId)), uses: version };
          } catch (error) {
            if (isNotFound(error)) return { id: skillId, uses: version, unavailable: 'Not found in the organization.' };
            throw error;
          }
        }));
        return pagedResponse(results, { hasMore: false, nextPage: null }, { assistantId: data.assistantId });
      }
      const page = data.page ?? 1;
      const limit = data.limit ?? DEFAULT_PAGE_SIZE;
      const response = await extendedApiRequest<SkillPage>(vapiClient, {
        method: 'GET',
        path: '/skill',
        query: { page, limit },
      });
      const { totalItems, currentPage, itemsPerPage } = response.metadata;
      const hasMore = response.metadata.hasNextPage ?? currentPage * itemsPerPage < totalItems;
      return pagedResponse(response.results.map(skillSummary), {
        page: currentPage, limit: itemsPerPage, totalItems, hasMore, nextPage: hasMore ? currentPage + 1 : null,
      });
    }
  );

  registerValidatedTool(
    server,
    'get_assistant_skill',
    {
      description: 'Gets an assistant skill with its instructions (content), tool names and metadata.',
      inputSchema: GetAssistantSkillInputSchema,
      annotations: readOnly('Get Assistant Skill'),
      recovery: READ_RECOVERY,
    },
    createToolHandler(async (data) => {
      const skill = await getSkill(vapiClient, data.id);
      return {
        ...skillSummary(skill),
        ...(skill.metadata ? { metadata: skill.metadata } : {}),
        content: skill.content,
      };
    })
  );

  registerValidatedTool(
    server,
    'create_assistant_skill',
    {
      description:
        '[BETA] Creates an assistant skill: instructions a saved assistant loads during a call when the conversation matches its description. ' +
        'Pass a SKILL.md file\'s text in skillMd, or name, description and content. ' +
        'Then attach it to a saved assistant with update_assistant skillIds. Skills are in private beta.',
      inputSchema: CreateAssistantSkillInputSchema,
      annotations: creates('Create Assistant Skill'),
      recovery: CREATE_RECOVERY,
    },
    createToolHandler(async (data) => {
      const { importNotes, ...fields } = data;
      const body = await prepareWrite(async () => checkedSkillWrite(fields));
      const skill = await extendedApiRequest<ApiSkill>(vapiClient, {
        method: 'POST', path: '/skill', body, maxRetries: 0,
      });
      return writeResult(skill, importNotes);
    })
  );

  registerValidatedTool(
    server,
    'update_assistant_skill',
    {
      description:
        '[BETA] Updates an assistant skill; omitted fields keep their values. Pass skillMd to replace it from a SKILL.md file. ' +
        'Assistants that list the skill in skillIds use the change on their next call; skillRefs pins keep their version.',
      inputSchema: UpdateAssistantSkillInputSchema,
      annotations: updates('Update Assistant Skill'),
      recovery: UPDATE_RECOVERY,
    },
    createToolHandler(async (data) => {
      const { id, importNotes, ...fields } = data;
      const body = await prepareWrite(async () => checkedSkillWrite(fields));
      const skill = await extendedApiRequest<ApiSkill>(vapiClient, {
        method: 'PATCH', path: `/skill/${segment(id)}`, body, maxRetries: 0,
      });
      return writeResult(skill, importNotes);
    })
  );
};
