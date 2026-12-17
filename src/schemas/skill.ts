import { z } from 'zod';
import { parseSkillMarkdown, SKILL_MARKDOWN_MAX_CHARACTERS } from '../tools/skill-markdown.js';

// Hand-written: the server SDK and the bundled schema snapshots predate the
// /skill routes and the model's skillIds/skillRefs. Field names and limits
// follow the API's CreateSkillDTO, UpdateSkillDTO and SkillRef.

export const SKILL_NAME_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const TOOL_NAME_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
const VERSION_PATTERN = /^v[1-9]\d*$/;
// The runtime's skill loader. The API refuses it as a skill tool name.
const RESERVED_TOOL_NAME = 'load_skill';
export const MAX_SKILLS_PER_ASSISTANT = 20;

// Discovery advertises only the format; the full check runs at execution.
const uuid = (description: string) => z.string().meta({ format: 'uuid' }).pipe(z.uuid()).describe(description);

export const skillFields = {
  name: z.string().min(1).max(64).regex(SKILL_NAME_PATTERN, 'Use lowercase letters, digits and single hyphens, e.g. refund-policy.')
    .describe('Kebab-case name the assistant loads the skill by, e.g. refund-policy (at most 64 characters).'),
  description: z.string().min(1).max(1024)
    .describe('What the skill covers and when to use it. The assistant reads this to decide when to load it.'),
  content: z.string().min(1).max(20_000)
    .describe('Markdown instructions the assistant loads during the call (at most 20,000 characters). Supports call variables such as {{customer.number}}.'),
  toolNames: z.array(z.string().regex(TOOL_NAME_PATTERN, 'Use 1-64 letters, digits, underscores or hyphens.')
    .refine(name => name !== RESERVED_TOOL_NAME, `${RESERVED_TOOL_NAME} is reserved for the tool that loads skills.`))
    .max(32).nullable()
    .describe('Function names of the assistant tools this skill holds: the assistant can call them only after loading the skill. null clears.'),
  metadata: z.record(z.string(), z.unknown()).nullable()
    .describe('Any JSON object, stored with the skill and not read by Vapi. null clears.'),
};

const skillMd = z.string().min(1).max(SKILL_MARKDOWN_MAX_CHARACTERS)
  .describe('A whole SKILL.md: YAML frontmatter with name and description, then the Markdown instructions. Other frontmatter goes to metadata.');

type SkillInput = {
  skillMd?: string; name?: string; description?: string; content?: string;
  toolNames?: string[] | null; metadata?: Record<string, unknown> | null;
};
type SkillWrite = Omit<SkillInput, 'skillMd'> & { importNotes?: string[] };

// A SKILL.md supplies name, description, content and metadata, so it cannot
// be combined with them. Its fields get the same checks as direct input,
// reported against skillMd. Returns null after adding issues.
function applySkillMarkdown(input: SkillInput, ctx: z.RefinementCtx): SkillWrite | null {
  const { skillMd: text, ...fields } = input;
  if (text === undefined) return fields;
  const mixed = (['name', 'description', 'content', 'metadata'] as const).filter(key => fields[key] !== undefined);
  for (const key of mixed) ctx.addIssue({
    code: 'custom', path: [key], message: 'skillMd already sets this; remove it, or edit the SKILL.md instead.',
  });
  if (mixed.length) return null;
  const parsed = parseSkillMarkdown(text);
  if (!parsed.ok) {
    ctx.addIssue({ code: 'custom', path: ['skillMd'], message: parsed.error });
    return null;
  }
  let valid = true;
  for (const key of ['name', 'description', 'content'] as const) {
    const result = skillFields[key].safeParse(parsed.skill[key]);
    if (!result.success) {
      valid = false;
      ctx.addIssue({
        code: 'custom', path: ['skillMd'],
        message: `${key === 'content' ? 'The body' : `Frontmatter ${key}`}: ${result.error.issues[0].message}`,
      });
    }
  }
  if (!valid) return null;
  return {
    ...fields,
    name: parsed.skill.name as string,
    description: parsed.skill.description as string,
    content: parsed.skill.content,
    ...(parsed.skill.metadata ? { metadata: parsed.skill.metadata } : {}),
    ...(parsed.notes.length ? { importNotes: parsed.notes } : {}),
  };
}

const skillWriteFields = {
  name: skillFields.name.optional(),
  description: skillFields.description.optional(),
  content: skillFields.content.optional(),
  toolNames: skillFields.toolNames.optional(),
  metadata: skillFields.metadata.optional(),
};

export const CreateAssistantSkillInputSchema = z.strictObject({
  skillMd: skillMd.optional(),
  ...skillWriteFields,
}).transform((input, ctx) => {
  const result = applySkillMarkdown(input, ctx);
  if (!result) return z.NEVER;
  const missing = (['name', 'description', 'content'] as const).filter(key => result[key] === undefined);
  for (const key of missing) ctx.addIssue({
    code: 'custom', path: [key], message: 'Required unless you pass skillMd.',
  });
  if (missing.length) return z.NEVER;
  return result as SkillWrite & { name: string; description: string; content: string };
});

// New tools take the target as id only: no legacy alias to carry.
export const UpdateAssistantSkillInputSchema = z.strictObject({
  id: uuid('Skill ID from list_assistant_skills or create_assistant_skill.'),
  skillMd: skillMd.describe('A whole SKILL.md. Replaces name, description, content and metadata (cleared when the file has no other frontmatter).').optional(),
  ...skillWriteFields,
}).transform((input, ctx) => {
  const { id, ...fields } = input;
  const result = applySkillMarkdown(fields, ctx);
  if (!result) return z.NEVER;
  // A re-imported file is the whole skill: metadata it lacks is cleared.
  const update: SkillWrite = fields.skillMd === undefined ? result : { ...result, metadata: result.metadata ?? null };
  if ((['name', 'description', 'content', 'toolNames', 'metadata'] as const).every(key => update[key] === undefined)) {
    ctx.addIssue({ code: 'custom', path: [], message: 'Pass at least one field to change, or skillMd.' });
    return z.NEVER;
  }
  return { id, ...update };
});

export const GetAssistantSkillInputSchema = z.strictObject({ id: uuid('Skill ID from list_assistant_skills.') });

export const ListAssistantSkillsInputSchema = z.strictObject({
  assistantId: uuid('Only the skills attached to this saved assistant, with the version each uses. Omit to list every skill in the organization.').optional(),
  page: z.number().int().min(1).optional().describe('Page number (default 1). Ignored with assistantId.'),
  limit: z.number().int().min(1).max(100).optional().describe('Skills per page (1-100; default 50). Ignored with assistantId.'),
});

// The skills an assistant can load, for create_assistant and update_assistant.
export const AssistantSkillFields = {
  skillIds: z.array(uuid('Skill ID.')).max(MAX_SKILLS_PER_ASSISTANT).optional()
    .describe('[BETA] Skills the assistant can load during calls; each follows its latest version. Replaces the list; [] detaches all. Max 20 skills.'),
  skillRefs: z.array(z.strictObject({
    skillId: uuid('Skill ID.'),
    version: z.string().regex(VERSION_PATTERN, 'Use a version label such as v2.').describe('Version label, e.g. v2.'),
  })).max(MAX_SKILLS_PER_ASSISTANT).optional()
    .describe('[BETA] Skills pinned to a version; needs assistant versioning. A pin wins over the same skill in skillIds. Replaces the list; [] unpins all.'),
};

export type AssistantSkillInput = {
  skillIds?: string[];
  skillRefs?: Array<{ skillId: string; version: string }>;
};
