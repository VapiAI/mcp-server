# Changelog

Each release lists the MCP tools and tool parameters it added, deprecated,
removed, renamed or changed, including changes to tool responses. Tool names, parameters and
response contracts are public API, so read
this before upgrading if you hard-code tool names in permission allowlists,
saved prompts, skills or scripts. See
[Tool changes and versioning](README.md#tool-changes-and-versioning) for what
counts as a breaking change and how it affects the version number.

## 0.5.0 (unreleased)

### Tool changes

**Added**

- `read_vapi` searches Vapi documentation, reads public skills, and looks up
  API schemas through a single tool.
- `get_assistant`, `get_call`, `get_tool`, and `get_phone_number` accept
  `fields` to read selected saved API fields. Omit it for the default response.

**Changed**

- `create_tool` and `update_tool` support API tool variants and accept API
  request fields at the top level.
- Tools that read or update a specific resource advertise `id` for that target.
  Older target ID arguments still work. If both names are supplied, their
  values must match. Arguments for related resources keep their own names.
- `create_assistant` and `update_assistant` accept Deepgram transcriber
  `language`, `numerals`, and `keyterm`. Updates preserve omitted settings
  when the component configuration stays the same.

**Deprecated**

- The 0.4.0 write shapes for `create_tool` and `update_tool` remain accepted.
  Move wrapped fields to their direct API locations and use the current
  function schema. See the [tool configuration guide](docs/tools/create_tool/usage.md).
- `ask_vapi_docs`, `search_skills`, `load_skill`, and `get_api_schema`
  remain callable by default. Move to the corresponding `read_vapi` modes
  `search_docs`, `search_skills`, `load_skill`, and `get_api_schema`.

## 0.4.0 (2026-12-03)

### Tool changes

**Added**

- `create_phone_number`: provisions a free Vapi US phone number in a requested
  area code and routes its inbound calls to a saved assistant.
- `update_phone_number`: routes an existing phone number's inbound calls to a
  saved assistant, clearing any squad or workflow route.
- Goal and Call Health tools, listed only when the host passes
  `registerAllTools(..., { callHealth: true })` or a local server runs with
  `VAPI_MCP_CALL_HEALTH=true`: `list_goals`, `save_goal`,
  `get_goal_performance`, `list_goal_calls`, `list_call_health_issues`,
  `get_call_health_issue`, `update_call_health_issue` and
  `get_call_goal_evaluation`.

**Changed**

- `list_phone_numbers` and `get_phone_number` return each number's
  `assistantId`, `squadId` and `workflowId`.
- `create_assistant` defaults to OpenAI GPT-4.1, the Vapi Elliot voice and the
  Soniox transcriber when `llm`, `voice` or `transcriber` is omitted.
- `list_assistants`, `list_calls`, `list_phone_numbers` and `list_tools` accept
  and ignore the legacy `context` and `llm_model` arguments that older cached
  tool definitions still send. They are not advertised in `tools/list`.
- Failed tool calls return `isError: true` with a structured
  `structuredContent.error` descriptor and recovery guidance. For Vapi 400 and
  422 responses it includes up to three sanitized validation messages.

**Deprecated**

- None.

**Removed**

- None.
