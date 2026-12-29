import { parse } from 'yaml';

// Reads a SKILL.md (Agent Skills format: YAML frontmatter, then a Markdown
// body) the way the dashboard's Import SKILL.md does: name and description
// come from the frontmatter, the body becomes the instructions, and the other
// frontmatter fields are kept in metadata. allowed-tools is dropped, since a
// Vapi skill's tools are set with toolNames.

// A SKILL.md is prose; this is far above the 20,000-character instruction cap,
// so only a wrong file reaches it.
export const SKILL_MARKDOWN_MAX_CHARACTERS = 256 * 1024;

const FIELD_KEYS = ['name', 'description'];
const DROPPED_KEYS = ['allowed-tools'];
// Keys that would mutate a prototype if copied into an object literal.
const UNSAFE_KEYS = ['__proto__', 'constructor', 'prototype'];
const SCRIPTS_MENTION = /(^|[\s(`'"])scripts\//m;
const FRONTMATTER = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/;

export type ParsedSkillMarkdown =
  | {
      ok: true;
      skill: { name: unknown; description: unknown; content: string; metadata?: Record<string, unknown> };
      // What the import left out, for the agent to act on.
      notes: string[];
    }
  | { ok: false; error: string };

export function parseSkillMarkdown(text: string): ParsedSkillMarkdown {
  const normalized = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const match = normalized.match(FRONTMATTER);
  if (!match) {
    return { ok: false, error: 'Start the file with YAML frontmatter holding name and description between --- lines.' };
  }
  let frontmatter: unknown;
  try {
    frontmatter = parse(match[1], { schema: 'core', maxAliasCount: 100 });
  } catch {
    return { ok: false, error: 'Could not parse the YAML frontmatter. Check its formatting and remove duplicate keys.' };
  }
  if (!frontmatter || typeof frontmatter !== 'object' || Array.isArray(frontmatter)) {
    return { ok: false, error: 'The frontmatter must be a YAML mapping with name and description.' };
  }
  const fields = frontmatter as Record<string, unknown>;
  if (typeof fields.name !== 'string' || typeof fields.description !== 'string') {
    return { ok: false, error: 'The frontmatter must include name and description as text.' };
  }
  const content = normalized.slice(match[0].length).replace(/^(?:[ \t]*\n)+|(?:\n[ \t]*)+$/g, '');
  const extra = Object.entries(fields).filter(([key]) =>
    !FIELD_KEYS.includes(key) && !DROPPED_KEYS.includes(key) && !UNSAFE_KEYS.includes(key));
  // Round-trip through JSON so metadata holds only what the API stores.
  const metadata = extra.length ? JSON.parse(JSON.stringify(Object.fromEntries(extra))) as Record<string, unknown> : undefined;
  const notes: string[] = [];
  const dropped = Object.keys(fields).filter(key => DROPPED_KEYS.includes(key));
  if (dropped.length) {
    notes.push(`${dropped.join(', ')} was not imported. Set the tools this skill holds with toolNames.`);
  }
  if (SCRIPTS_MENTION.test(content)) {
    notes.push('The instructions mention scripts/. Vapi does not run scripts or read other files from the skill folder.');
  }
  return {
    ok: true,
    skill: { name: fields.name, description: fields.description, content, ...(metadata ? { metadata } : {}) },
    notes,
  };
}
