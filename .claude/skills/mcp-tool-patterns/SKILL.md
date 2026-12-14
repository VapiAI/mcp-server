---
name: mcp-tool-patterns
description: Structural rules for tools in the Vapi MCP server. Covers how tools are defined and registered, the advertised and validated input schemas, error and result shapes, annotations, naming and deprecation, and tests. Use when adding, changing or reviewing anything in src/tools, src/schemas or the registration path, when touching registerValidatedTool, McpServer or registerTool, during the SDK v2 migration, or when someone proposes wrapping, patching or subclassing the MCP SDK.
---

# MCP tool patterns

These rules keep every tool the same shape, so the server stays easy to review and easy to move to SDK v2. They come from the MCP spec, the TypeScript SDK's own docs and issues, and how well-run public servers are built: Sentry, Neon, Supabase, Playwright, Cloudflare, GitHub, and the reference servers. Sources are listed in [references/sources.md](references/sources.md).

Where the code today breaks a rule, the deviation is listed under "Known debt" at the end. **Do not copy a deviation into new code.** Fix one only when your change is already in that code; otherwise leave it for its own PR.

## 1. One way in: every tool goes through the shared registration path

- Register every tool through `registerValidatedTool` in `src/tools/validation.ts`. Do not call `server.registerTool` directly from a tool file. Tests that build throwaway servers are the only exception. `registerValidatedTool` returns the SDK's `RegisteredTool`, so needing `update({ enabled })` is not a reason to bypass it.
- Cross-cutting behavior belongs in that one path and nowhere else: input validation, the error boundary, credential redaction, deprecation notices, telemetry.
- When a tool needs that behavior to differ, it declares it on its definition. For example, per-status recovery text goes in `recovery` (a `ToolRecovery`, or a function of the parsed input). Shared code never branches on the tool's name (`if (context.tool === 'create_call')`).
- Combine behaviors by wrapping the handler: `withX(withY(handler))`, as `withToolErrorHandling` and `withDeprecationNotice` already do. SDK maintainers recommend this, and Sentry and Cloudflare build their servers this way.
- **Never** do any of the following:
  - monkey-patch `server.registerTool`;
  - subclass `McpServer` to override `validateToolInput` or `createToolError`;
  - touch SDK private state (`_registeredTools`, `_requestHandlers`);
  - replace `tools/list` or `tools/call` through `server.server.setRequestHandler` on an `McpServer`.

  The modelcontextprotocol/servers filesystem server and Sentry do some of these, and they label them as hacks. If you think you need one, stop and raise it.
- Choose which tools a connection sees at registration time, from explicit options: `registerAllTools(server, client, { callHealth, legacyKnowledgeTools })`. To switch a tool on or off later, use `RegisteredTool.update({ enabled })`; the SDK then sends `list_changed`. Never read environment variables inside `src/tools`. Only the entry point (or the hosted adapter) turns configuration into these options.
- Target shape, which we are moving toward: each tool is a data object built with an identity `defineTool({ name, title, description, inputSchema, annotations, recovery?, deprecation?, handler })` and collected in a registry array. One `registerTools(server, tools, deps)` loop registers all of them. This lets tests and filters read the whole catalog, and it makes the wrapper impossible to bypass. New tool families should be written in this shape once it exists.

## 2. Input schemas: what we validate and what we advertise

**What we validate.** The zod schema is the contract. It is parsed exactly once, inside the registration path, before the handler runs.
- Where the public API defines the shape, import its constraints from the bundled OpenAPI snapshots, not by hand-copying them. See [docs/openapi-validation.md](../../../docs/openapi-validation.md) and `npm run schemas:snapshot`.
- Use `z.strictObject` when the fields are forwarded to the API, so an unknown field is rejected rather than silently dropped.
- Give every field a `.describe()`.
- Prefer `z.uuid()`, ISO datetime and enums over free strings.

**What we advertise.** `tools/list` shows a compact JSON Schema. By default this is `summarizeInputSchema(z.toJSONSchema(schema, { io: 'input', target: 'draft-07' }))`.
- `advertisedInputSchema` replaces the summary only when the contract is **generated** from the same source as the validator. Today that is `writeContract(...)` for `create_tool` and `update_tool`. Never write or maintain a second JSON Schema by hand.
- The advertised schema may be broader than the validator, but it must never be narrower: anything the validator accepts must also pass the advertised schema.
- Large provider catalogs and recursive API definitions do not go into `tools/list`. Agents fetch them on demand through `read_vapi` (`search_api_schema` / `get_api_schema`).
- The root is `type: "object"` with `properties`.
- Advertise `anyOf`, not `oneOf`, because summarized branches can overlap.
- No `$ref`, `$defs` or `definitions`; the catalog test enforces this.
- Be lenient about input without advertising the leniency. Deprecated argument names (such as `assistantId` alongside `id`) and JSON-string configs are accepted and normalized by the zod schema. Only the canonical form is advertised.

**How the compact schema reaches the SDK.** The SDK has no supported hook, in either major version, for formatting validation errors ourselves (typescript-sdk issues #1160 and #2879). So we hand the SDK a schema that only *describes* the input and accepts anything, then run our own parse inside the callback. Only `registerValidatedTool` may do this. Do not repeat the technique anywhere else.
- **SDK 1.x (main today):** `z.object({}).passthrough().meta(advertised)`. This works because zod 4 merges `.meta()` keys into the JSON Schema it emits. It is a side effect, not an API: every advertised schema picks up `additionalProperties: {}` from `.passthrough()`. Do not depend on that or extend it.
- **SDK v2 (PRs 88 and 90):** a small `StandardSchemaWithJSON` adapter, which the SDK documents and supports.
  - `~standard.validate` returns the value unchanged.
  - `~standard.jsonSchema.input()` returns the same advertised schema as above, cached.
  - Its `$schema` is set explicitly to draft-07, because the SDK always asks for draft-2020-12 while our summary is produced as draft-07.
  - Do **not** use `fromJsonSchema(summary)` here: it would validate input against the pruned schema.

## 3. Errors: always a tool result, never a throw

Follow the spec (SEP-1303): API failures, bad input and business-rule failures are **tool execution errors**, returned as `{ isError: true, content, structuredContent }`. Protocol errors are left to the SDK (unknown tool, malformed request).

- **Input validation failure:** `validationErrorResponse` returns `isError` with a `- path: message` list, plus `structuredContent.validationError { code: 'INVALID_ARGUMENTS', tool, issues[], truncated }`. Pick the union branch that matches the supplied `provider` or `type`, and cap the issue list.
- **Execution failure:** goes through `createErrorResponse`, which returns `structuredContent.error { source, code, status?, outcome, recovery, details?, validation?, validationIssues?, retryAfterMs?, requestId? }`. The text block is the same information in readable form.
- **Upstream 400/422 field issues** are reduced to sanitized `validationIssues`, so the agent can fix the request without us forwarding raw provider text.
- **Writes report `outcome: 'uncertain'`** when the request may have reached Vapi (timeout, 429, 5xx, transport failure). The recovery text then tells the agent to check the resource's state before retrying.
  - Work done before the request is sent goes inside `prepareWrite`, so its failure reports "the write was not attempted".
  - Non-idempotent POSTs (`create_call`, `create_phone_number`) pass `{ maxRetries: 0 }`.
- **Never pass upstream error text through as-is.** It can echo submitted secrets. Map recognized diagnostics to fixed text (see `clientErrorDiagnostics`) and run anything else through `redactErrorMessage`.
- **Knowledge sources** (`read_vapi`) report a miss or an upstream failure as a result with a status and a `recovery`, not as free-form error text.
- Handlers may throw. The registration boundary turns the throw into a result, so handlers should not each have their own catch-all `try/catch` that returns text. A locally caught failure that returns text without `isError: true` is a bug.
- Log only to stderr (`console.error`), and only redacted text. Stdout is the stdio transport.

## 4. Results

- A success result is `createSuccessResponse(data)`: redacted, JSON in one text block.
- When a tool returns `structuredContent`, it must **also** return the same JSON as text, for older clients (the spec says SHOULD). Keep the first text block as the primary payload, because existing clients parse it.
- Add `outputSchema` only once the response shape is stable and you can test it. Once declared, every success must return matching `structuredContent`, because the SDK validates it. Keep output objects open (no `additionalProperties: false`) so adding a field later does not break clients.
- List tools use `createV1ListHandler`: `results`, plus `pagination { pageSize, hasMore, nextBefore, warning? }`. Never hand-roll pagination.
- `get_*` tools return a summary by default and accept `fields` for selected saved API fields (see `resource-details.ts`). Large or nested fields (transcripts, snapshots) stay out of list and summary responses.

## 5. Annotations, title, _meta

- Every tool sets annotations through `src/tools/annotations.ts`: `readOnly(title)`, `creates(title, openWorld?)` or `updates(title)`. Never write a literal annotations object. The spec defaults are unsafe (`destructiveHint: true`, `openWorldHint: true`), so every hint is set explicitly.
- `openWorldHint: true` only when the tool reaches outside Vapi's own domain: dialing a phone, buying a number, the docs MCP, public skills on GitHub.
- The SDK shows `title` before `annotations.title`. We currently set the title only through the annotation helpers. Keep the two from drifting apart: if a top-level `title` is added, generate it from the same helper.
- `_meta` keys use a vendor prefix ending in `/`:
  - `ai.vapi/` for our own keys (`ai.vapi/deprecated`);
  - another vendor's prefix only for that vendor's documented key (`anthropic/requiresUserInteraction` on tools that place calls or spend money).

  Never use a prefix whose second label is `modelcontextprotocol` or `mcp`.

## 6. Names, descriptions and deprecation

- **Name.** Use `snake_case` `verb_noun` (`list_calls`, `create_assistant`), limited to `[a-z0-9_]` and at most 64 characters. The read-only prefixes (`list_`, `get_`, `read_`, `search_`, `load_`, `ask_`) are what the catalog test uses to expect `readOnlyHint`.
- **Changing names, parameters or responses.** These are public API. Never rename or remove a tool or a parameter outright. Add the new one, then deprecate the old one through `src/tools/versioning.ts`: `deprecateTool` and `withDeprecationNotice` for a tool, `deprecateParameter` for a parameter. Keep it at least `MIN_DEPRECATION_DAYS` before removing it.
- **Record every change.** Add an entry to `CHANGELOG.md` under Added, Changed, Deprecated or Removed. The README's "Tool changes and versioning" section defines what counts as breaking.
- **Description.** One to three sentences covering:
  1. what it does, in domain words;
  2. when to use it, or which tool comes next ("Reuse the returned assistant ID with create_call");
  3. optionally, the skill to load: `read_vapi({"mode":"load_skill","name":"…"})`.
- Keep descriptions under about 500 characters. Put rules in the schema (`min`, `max`, `enum`, `format`), not in prose. Long usage material goes in `docs/tools/<tool_name>/usage.md` (see `AGENTS.md`), not in the description.

## 7. Module layout

- `src/tools/<domain>.ts` holds one domain's tools. `src/schemas` holds the zod contracts and OpenAPI snapshots. `src/transformers` maps between MCP input/output and SDK DTOs. `src/tools/{validation,utils,annotations,list,versioning}.ts` are the shared registration path. Tool files hold only definitions and thin handlers.
- Get dependencies (`VapiClient`, `PublicSkills`, fetchers) through the registration arguments. Never create them at module scope.
- Never read private SDK fields. The one exception, `resolveBaseUrl` in `src/client.ts`, shows the pattern for when you must: one adapter function with a comment explaining why. Do not add a second.
- Delete a helper once nothing uses it. Code needed only by tests or examples (such as `parseToolResponse`) belongs in test support, not in the shipped `src/utils`.
- Keep the server factory (`createMcpServer`) free of side effects. Transport startup and `process.exit` belong only in the bin entry.

## 8. Tests that every tool change needs

All of these run in process: `Client` plus `InMemoryTransport.createLinkedPair()`, with a stubbed `VapiClient`.

1. **Catalog snapshot.** `src/__tests__/fixtures/tools-list.json` (and `tools-list-call-health.json` for gated tools) must change deliberately. Review the diff of the advertised schema, the description and the annotations, and say why it changed in the PR and in `CHANGELOG.md`.
2. **Catalog checks** in `mcp-tools-list.test.ts` already require a title, `readOnlyHint` matching the name prefix, `destructiveHint` on `update_*`, an explicit `openWorldHint`, and no `$ref` or `$defs`. Extend that test rather than adding a parallel one. Still missing: name format and description length.
3. **Validation feedback.** A bad input returns `isError` with `structuredContent.validationError`, and the API stub is never called.
4. **Execution errors.** An SDK error becomes a `structuredContent.error` with the right `outcome` and the tool's declared `recovery`. Writes send exactly one request.
5. **Redaction.** Secrets in an upstream response or error never reach the result.

## 9. SDK v2 migration

- **Status.** `@modelcontextprotocol/server` 2.x has been out since 2026-07-27. 1.x gets fixes only until roughly late January 2027.
- **How it is split.** Two stacked PRs:
  - PR 88 runs the codemod (`npx @modelcontextprotocol/codemod@latest v1-to-v2 .`) with no behavior change.
  - PR 90 replaces the 1.x stand-in with the `StandardSchemaWithJSON` adapter described in section 2.

  Keep that split. The mechanical PR must not change behavior, and each catalog diff must be explained.
- **Expected catalog changes.** v2 converts zod to draft-2020-12. Tools whose schema the SDK converts itself (today the ones registered directly) therefore advertise a 2020-12 `$schema`. Tools that go through the adapter keep draft-07 because they declare it. Moving everything to one dialect is a separate change.
- **The adapter must advertise exactly what the 1.x path does:** `advertisedInputSchema` when one is given, otherwise the summary. Any registration option added on 1.x after PR 90 was opened has to be carried over when that PR is rebased.
- **Middleware.** v2's `server.server.use('tools/call', …)` is experimental. Keep handler composition until SEP-3371 ships as a stable API.

## Checklist for a new or changed tool

- [ ] zod input schema in `src/schemas`, built from OpenAPI where the API defines it; every field described; `strictObject` if forwarded to the API
- [ ] registered through `registerValidatedTool`, with annotations from `annotations.ts` and tool-specific `recovery` declared on the definition
- [ ] `snake_case` verb_noun name, short description that names the next tool
- [ ] handler builds the DTO through a transformer; writes use `prepareWrite`; non-idempotent POSTs disable SDK retries
- [ ] result through `createSuccessResponse` or `createV1ListHandler`; `structuredContent` comes with a text mirror
- [ ] renames and removals go through `versioning.ts` deprecation; `CHANGELOG.md` entry; `docs/tools/<name>/usage.md` and README row per `AGENTS.md`
- [ ] tools-list fixture updated and the diff reviewed; validation, error and redaction tests added

## Known debt (do not copy; fix only in a focused PR)

| Where | Deviation | Rule |
| --- | --- | --- |
| `tools/read-vapi/index.ts` | Calls `server.registerTool` directly. Validation errors come from the SDK's stringified ZodError instead of `validationErrorResponse`. | 1, 3 |
| `tools/legacy-knowledge.ts` | Calls `server.registerTool` directly. Its `legacyResult` catch returns error text with no `structuredContent.error`. | 1, 3 |
| `tools/utils.ts` `createErrorResponse` | Branches on `context.tool === 'create_call'` and `'create_phone_number'`, although per-tool `recovery` exists. | 1 |
| `tools/validation.ts` | `write` is inferred from `annotations.readOnlyHint === false` and not declared. | 1, 5 |
| `tools/utils.ts` | Unused helpers: `createParamsSchema`, `createIdParamSchema`, `withErrorHandling`, `withSchemaFiltering`, `filterResponseWithSchema`. | 7 |
| `tools/assistant.ts` | Commented-out `console.log` in `create_assistant`. `get_assistant` has a local try/catch that logs and rethrows, and a dead `!assistant` check. | 3, 7 |
| `utils/response.ts` | `parseToolResponse` is test and example support but ships in `src`. | 7 |
| `index.ts` | Exports `createMcpServer` from the module that runs `main()` when it loads. | 7 |
| `mcp-tools-list.test.ts` | No check of name format or description length. | 8 |
