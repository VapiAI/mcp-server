# Changelog

Each release lists the MCP tools and tool parameters it added, deprecated,
removed, renamed or changed, including changes to tool responses. Check these
notes before upgrading if your allowlists, prompts, skills or scripts rely on
specific tool names, parameters or response shapes. See
[Tool changes and versioning](README.md#tool-changes-and-versioning) for what
counts as a breaking change and how it affects the version number.

## Unreleased

### Tool changes

**Added**

- 18 Call Health improvement tools (early access), listed with the existing
  `callHealth` option of `registerAllTools` or `VAPI_MCP_CALL_HEALTH=true`:
  - `create_call_health_improvement`, `list_call_health_improvements`,
    `get_call_health_improvement`, `create_call_health_improvement_version`,
    `report_call_health_improvement_steps` and
    `get_call_health_improvement_limits` request a drafted fix for an
    assistant's issues, read it, and report the steps applied.
  - `create_call_health_configuration_lock`,
    `list_call_health_configuration_locks`,
    `get_call_health_configuration_lock`,
    `delete_call_health_configuration_lock`,
    `create_call_health_writing_advice`, `list_call_health_writing_advice`,
    `get_call_health_writing_advice` and `delete_call_health_writing_advice`
    manage the rules every draft follows.
  - `attach_call_health_constraint`, `list_call_health_constraint_attachments`,
    `get_call_health_constraint_attachment` and `detach_call_health_constraint`
    put a lock or advice in force for an assistant.

  An organization without early access gets a 403 that links the access form.

## 0.5.1

### Tool changes

**Changed**

- `create_tool` and `update_tool` declare every API field at the top level of
  their input schemas, with the types the tool variants accept. Clients that
  read only top-level properties can send fields such as `messages`,
  `server` and `timeoutSeconds` with their types instead of as JSON text.
- `create_tool` and `update_tool` input schemas describe only the current
  payload shape. The deprecated 0.4.0 shape is still accepted, and its results
  end with a deprecation notice that says how to move.
- `get_assistant`, `get_call`, `get_tool`, and `get_phone_number` accept up to
  20 `fields` paths, up from 6.
- `create_assistant` and `update_assistant` accept provider settings
  for `llm`, `voice` and `transcriber`, such as
  `transcriber.language`, `voice.speed` and `llm.temperature`, instead of only
  the provider, model and voice ID. Custom voices, custom transcribers, custom
  LLMs, Neuphonic and Speechmatics, which need extra required fields, are now
  available. `llm.messages` and `llm.toolIds` errors point to `instructions`
  and `toolIds`. Use `llm.workflowId` for saved workflows. Model changes keep
  the stored knowledge base. Writes reject masked credential placeholders.
  `get_assistant` field reads preserve transcription vocabulary and
  `model.promptCacheKey`. When changing a custom LLM's origin, replace
  stored headers or clear them with `llm.headers: {}`.
- `create_assistant` and `update_assistant` list each field's providers in
  their input schemas. Find provider schema names through `read_vapi` with
  `mode` set to `search_api_schema` and `tool` set to `create_assistant` or
  `update_assistant`.
- The bundled API schema is refreshed. Assistant tools accept current models
  such as Soniox `stt-rt-v6`, which Vapi saves for the default transcriber, and
  `claude-sonnet-5-5`.

## 0.5.0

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
  Arguments for related resources keep their own names.
- `create_assistant` and `update_assistant` accept Deepgram transcriber
  `language`, `numerals`, and `keyterm`. Updates preserve omitted settings
  when the component configuration stays the same.

**Deprecated**

- Older target ID arguments such as `assistantId` on `get_assistant` and
  `toolId` on `update_tool` remain accepted. Use `id` for new calls. If you
  supply both names, their values must match.
- The 0.4.0 write shapes for `create_tool` and `update_tool` remain accepted.
  Move fields from wrappers such as `apiRequest` and `additionalFields` to
  their direct API locations. See the
  [tool configuration guide](docs/tools/create_tool/usage.md) for per-type
  wrappers and function fields.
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
