# Input validation from OpenAPI

Most Vapi API tools validate input with imported OpenAPI constraints through
Zod's experimental `z.fromJSONSchema()`, pinned to Zod 4.6.7. This covers
assistant names/LLMs/voices/transcribers, call schedules and customer numbers,
lookup/update IDs, function parameters, transfer destinations, HTTP methods,
timeouts and retry plans, plus all 12 simulation tools. The four default list
tools use local schemas for pagination, with additional filters for `list_calls`.
Goal and Call Health tools use local schemas for routes outside the public
OpenAPI spec.

`src/schemas/assistant-openapi.json` is the compact projection for the original
tool surfaces (the filename is retained from the initial assistant cutover). It
records the [public API spec](https://api.vapi.ai/api-json) source SHA-256 and
includes the recursive JSON-schema definitions needed for function parameters
and request bodies. Builds and installs use it without network access. Refresh
explicitly with `npm run schemas:snapshot`, or pass a saved spec with
`npm run schemas:snapshot -- /path/spec.json`.

`npm run schemas:refresh` does the whole refresh: it updates the snapshots,
regenerates the `tools/list` test fixture, runs the typecheck, tests and package
test, and writes a summary of provider and model changes (pass `--spec` to use a
saved spec). Every Monday, `.github/workflows/refresh-schemas.yml` runs it from
the default branch. When the snapshots changed, it opens a new pull request on an
`automation/refresh-api-schemas/` branch, as a draft when a check fails, and
closes older refresh pull requests that nobody else has pushed to. Older pull
requests with someone else's commits stay open, and the new pull request lists
them. If an untouched refresh pull request already has the same changes, the run
updates its summary and draft state instead of opening another.

`src/schemas/simulation-openapi.json` bundles the full simulation DTOs and their
referenced definitions from the same public spec. The same refresh command
updates all three snapshots. Simulation validation includes names, folder paths,
UUIDs, instructions, evaluations, nested tester assistants and structured
outputs. Scenario/suite `additionalFields` are validated after merging, so they
cannot override an API constraint. Large nested assistant and structured-output
objects have compact advertised envelopes; their full API contracts are checked
at runtime. The shared summary projection omits long documentation and recursive
definitions from simulation discovery. Runtime input validation reads the bundled schemas.

`src/schemas/tool-openapi.json` bundles the API create and update tool request
variants and their referenced schemas. Runtime validation and the
[tool configuration lookups](tools/create_tool/usage.md) through `read_vapi`
use this snapshot.

Simulation aliases remain local adapters: `run_simulations` takes exactly one
assistant/squad target and at least one simulation/suite ID, then builds the API
request. Integer iterations and integer page sizes of 1–100 are MCP policies;
API iteration bounds and parameter formats come from the snapshot. The item
lookup endpoint publishes plain strings for its IDs, so those are not assigned
UUID constraints from a different endpoint.

The shared normalizer also represents empty preset enums as always-failing
branches and preserves property names such as `oneOf` and `default` when walking
JSON Schema definitions.

When upgrading `@vapi-ai/server-sdk`, refresh and review the bundled schema in
the same PR, then run `npm run typecheck`, `npm test`, and `npm run test:package`.
Check changes against the SDK's request types and the [MCP adapters](../src/tools). The
public endpoint serves the current API spec, not a spec version tied to the SDK
release, so refreshing does not by itself guarantee compatibility. Keep the
reviewed schema bundled with the release; do not refresh it during installation
or startup.

The adapter documents published contract corrections: overlapping enum/string
`oneOf` alternatives become `anyOf`; duplicate enum values and JavaScript regex
delimiters are removed; the contradictory object/string-enum annotation on
`BackoffPlan.type` is corrected. Provider variants reject undeclared fields.
Spec defaults do not inject request fields; MCP defaults remain separate.
The assistant tools accept provider-specific `llm`, `voice` and `transcriber`
settings. Neuphonic's `language` is an ISO language string such as `en`,
despite the object type published for primary and fallback voices.
Pass the prompt in `instructions` and saved tool IDs in `toolIds`. Use
`llm.workflowId` for a saved Vapi workflow. Inline workflows and direct
`llm.knowledgeBase` changes require the dashboard or Assistant API.

The advertised input schema lists providers and common settings. Use
`read_vapi` with `search_api_schema` and `tool` set to `create_assistant` or
`update_assistant` to find schema names, then `get_api_schema` to inspect one.
To confirm saved settings, call `get_assistant` with `fields` such as
`voice.speed` and `transcriber.language`. Replace masked credentials before
copying a configuration into a write.

`update_assistant` preserves omitted settings on the current provider and model
when the voice ID also stays the same for voice updates. If the input allows
omitting the model, it stays as-is for a sparse edit. Supplied values such as
`false` and empty arrays override stored settings.

Changing a provider, model (including a version in the model ID), or voice ID
replaces that component's configuration. Instructions, messages, attached tools
and the stored knowledge base carry over across LLM switches. Other settings can change
independently. Before switching, inspect the full current configuration in the
Vapi dashboard or Assistant API and check what the target supports with
`read_vapi` with `get_api_schema` or `search_docs`. Explicitly include supported settings
`update_assistant` accepts, such as `language: "es"` if the target accepts it.
Use the dashboard or API for assistant settings outside the MCP input, such as
analysis plans or hooks. Call out important settings that cannot be retained.

MCP adapters preserve field aliases for assistant and simulation inputs.
Response summaries use MCP-specific representations.

Validation failures return `isError: true`, concise text and structured
`validationError` details: tool name, issue code, field path, message and allowed
choices where relevant. Errors select the supplied provider's union branch,
include at most 12 issues and 8 allowed choices per issue, and indicate
truncation. Submitted values and credential contents are not echoed. Agents
should correct the listed fields and retry; a validation failure never invokes
the API handler. Tests exercise this correction loop through a real MCP client.

Upstream failures retain the HTTP status and supported recovery information.
For 400 and 422 responses, MCP returns up to three distinct Vapi validation
messages in `structuredContent.error.validationIssues`. A message may repeat
an input the agent supplied if Vapi includes it. Each message is capped at
300 characters with a trailing `…` when cut. Labeled credentials, well-known key
formats, and stored header values restored during an update are redacted.
The `validation` field is `sanitized` when issues are present and `opaque` when
there are no usable messages. The error handler skips generic messages such as
`Bad Request` and omits the other upstream response body fields from the tool
error.

`tools/list` advertises a compact input summary derived from the same validators:
field names, basic types, required fields, defaults, and short constraints. It
omits provider/model catalogs, lengthy API documentation, and recursive schema
definitions. The full OpenAPI-derived validator still runs before any API call;
the advertised summary is intentionally broader. Catalog tests check the
`tools/list` payload, including annotations and nested schemas. Without the
legacy knowledge tools, the limits are 52 KiB by default and 64 KiB with
Call Health enabled. During migration, listing the legacy tools raises the
respective limits to 56 KiB and 68 KiB.

`npm test` includes schema contract tests, independent Ajv parity cases, and
validation-feedback tests. The existing live compatibility
suites cover read-only resources and disposable assistants/custom tools.
