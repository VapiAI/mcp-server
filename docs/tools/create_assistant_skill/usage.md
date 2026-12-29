# `create_assistant_skill`

A skill is a set of instructions a saved assistant loads during a call when the
conversation matches the skill's description. Skills are in private beta; see
the [Skills guide](https://docs.vapi.ai/assistants/skills). The skill tools are
listed only when the server is started with `VAPI_MCP_SKILLS=true` or
registered with `{ skills: true }`.

## Create a skill from a SKILL.md

Pass the whole file in `skillMd`. The import matches the dashboard's
**Import SKILL.md**:

- The `name` and `description` frontmatter fields become the skill's name and
  description, and the body becomes its instructions (`content`).
- Other frontmatter fields, such as `license` or `metadata`, are kept in the
  skill's `metadata`.
- `allowed-tools` is not imported. Name the assistant tools the skill holds in
  `toolNames` instead: the assistant can call them only after loading the
  skill.
- Other files in the skill's folder and any `scripts/` are not imported. Vapi
  does not run scripts.

```json
{
  "skillMd": "---\nname: reschedule-appointment\ndescription: Use when the caller wants to move an existing appointment.\n---\n\n## Steps\n1. Confirm the caller by name and date of birth.\n2. Call lookup_availability for the new day.\n3. Read back the new time and call move_appointment only after the caller says yes.",
  "toolNames": ["lookup_availability", "move_appointment"]
}
```

The name must be kebab-case (`refund-policy`), at most 64 characters, and
unique in the organization. Instructions are limited to 20,000 characters.
The result lists anything the import left out in `importNotes`.

To create a skill without a file, pass `name`, `description` and `content`
instead of `skillMd`.

## Attach it to an assistant

Skills attach to saved assistants. Pass the skill's `id` to `update_assistant`:

```json
{ "id": "<assistant id>", "skillIds": ["<skill id>"] }
```

`skillIds` replaces the assistant's list, so include the skills it already has;
`list_assistant_skills` with `assistantId` shows them. Each skill in `skillIds`
follows its latest version. To pin a version, use `skillRefs`, for example
`[{ "skillId": "<skill id>", "version": "v2" }]`; pins need assistant
versioning. An assistant can have at most 20 skills. Inline assistants passed to
`create_call`, squads, campaigns and scheduled or batch calls can't carry
skills: use a saved assistant.

## Update a skill

`update_assistant_skill` changes only the fields you pass. Pass `skillMd` to
replace the skill's name, description, instructions and metadata from a file.
Assistants that list the skill in `skillIds` use the change on their next call;
`skillRefs` pins keep their version.

## Check it during a call

In the call's messages, the assistant calls `load_skill` with the skill's name,
and the tool result holds the skill's instructions.
