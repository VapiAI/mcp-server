---
name: mcp-tool-patterns
description: Structural rules for tools in the Vapi MCP server. Covers how tools are defined and registered, the advertised and validated input schemas, error and result shapes, annotations, naming, and tests. Use when adding, changing or reviewing anything in src/tools, src/schemas or the registration path, when touching registerValidatedTool, McpServer or registerTool, or when someone proposes wrapping, patching or subclassing the MCP SDK.
---

# MCP tool patterns

These rules keep every tool the same shape, so the server stays easy to review and easy to move to SDK v2. They come from the MCP spec, the TypeScript SDK's own docs and issues, and how well-run public servers are built: Sentry, Neon, Supabase, Playwright, Cloudflare, GitHub, and the reference servers. Sources are listed in [references/sources.md](references/sources.md).

Where the code today breaks a rule, the deviation is listed under "Known debt" at the end. **Do not copy a deviation into new code.** Fix one only when your change is already in that code; otherwise leave it for its own PR.

## 1. One way in: every tool goes through the shared registration path

- Register every tool through the repo's single helper (today `registerValidatedTool` in `src/tools/validation.ts`). Do not call `server.registerTool` directly from a tool file. Tests that build throwaway servers are the only exception.
- Cross-cutting behavior belongs in that one path and nowhere else: input validation, the error boundary, credential redaction, telemetry. If a tool needs that behavior to differ, it declares it on its definition (for example `write`, or a recovery hint for uncertain outcomes). Shared code never branches on the tool's name (`if (tool === 'create_call')`).
- Combine behaviors by wrapping the handler: `withX(withY(handler))`. SDK maintainers recommend this, and Sentry and Cloudflare build their servers this way.
- **Never** do any of the following:
  - monkey-patch `server.registerTool`;
  - subclass `McpServer` to override `validateToolInput` or `createToolError`;
  - touch SDK private state (`_registeredTools`, `_requestHandlers`);
  - replace `tools/list` or `tools/call` through `server.server.setRequestHandler` on an `McpServer`.

  The modelcontextprotocol/servers filesystem server and Sentry do some of these, and they label them as hacks. If you think you need one, stop and raise it, because the SDK v2 migration (section 9) is the supported fix.
- Target shape, which we are moving toward: each tool is a data object built with an identity `defineTool({ name, title, description, inputSchema, annotations, write?, handler })` and collected in a registry array. One `registerTools(server, tools, deps)` loop registers all of them. This lets tests and filters read the whole catalog, and it makes the wrapper impossible to bypass. New tool families should be written in this shape once it exists.

## 2. Input schemas: what we validate and what we advertise

**What we validate.** The zod schema in `src/schemas` is the contract, and it is parsed exactly once, inside the registration path, before the handler runs.
- Use `z.strictObject` when the fields are forwarded to the API, so an unknown field is rejected rather than silently dropped.
- Give every field a `.describe()`.
- Prefer `z.uuid()`, ISO datetime and enums over free strings.

**What we advertise.** `tools/list` shows a compact JSON Schema produced by `summarizeInputSchema(z.toJSONSchema(schema, { io: 'input' }))`. It may be broader than the validator, but it must never be narrower: anything the validator accepts must also pass the advertised schema.
- Large provider catalogs and recursive API definitions do not go into `tools/list`. Agents fetch them on demand through `get_api_schema`.

**How the compact schema reaches the SDK (SDK 1.x only).** `registerValidatedTool` registers `z.object({}).passthrough().meta(summary)` as the SDK-visible schema. This works because zod 4 merges `.meta()` keys into the JSON Schema it emits, and the SDK's own parse then accepts anything, so our parse is the one that counts.
- SDK 1.32 has no supported hook for a custom advertised schema or a custom validation message. Upstream requests for one are open: typescript-sdk issues #1160, #1757 and #2879.
- This trick is allowed **in that one function only**. Do not repeat it, extend it, or depend on its side effects. For example, every advertised schema now carries `additionalProperties: {}` from `.passthrough()`.
- In SDK v2 it is replaced by a documented `StandardSchemaWithJSON` adapter (section 9).

**Rules for the advertised schema:**
- The root is `type: "object"` with `properties`.
- Branches in `anyOf` are not exclusive, so we advertise `anyOf`, not `oneOf`.
- Use draft-07, generated once per tool, never written by hand.
- Do not hand-maintain a second JSON Schema next to the zod one.
- Be lenient about input without advertising the leniency. A config object may also arrive as a JSON string, and the zod schema decodes it; we do not advertise the string form.

## 3. Errors: always a tool result, never a throw

Follow the spec (SEP-1303): API failures, bad input and business-rule failures are **tool execution errors**, returned as `{ isError: true, content, structuredContent }`. Protocol errors are left to the SDK (unknown tool, malformed request).

- **Input validation failure:** `isError` with a `- path: message` list, plus `structuredContent.validationError { code: 'INVALID_ARGUMENTS', tool, issues[], truncated }`. Pick the union branch that matches the supplied `provider` or `type`, and cap the issue list.
- **Execution failure:** go through `createErrorResponse`. It returns `structuredContent.error { source, code, status?, outcome, recovery, details?, retryAfterMs?, requestId? }`. The text block is the same information in readable form.
- **Writes report `outcome: 'uncertain'`** when the request may have reached Vapi (timeout, 429, 5xx, transport failure). The recovery text then tells the agent to check the resource's state before retrying.
  - Work done before the request is sent goes inside `prepareWrite`, so its failure reports "the write was not attempted".
  - Non-idempotent POSTs (`create_call`) pass `{ maxRetries: 0 }`.
- **Never pass upstream error text through as-is.** It can echo submitted secrets. Map recognized diagnostics to fixed text (see `clientErrorDiagnostics`) and run anything else through `redactErrorMessage`.
- Handlers may throw. The registration boundary turns the throw into a result, so handlers should not each have their own catch-all `try/catch` that returns text. A locally caught failure that returns text without `isError: true` is a bug.
- Log only to stderr (`console.error`), and only redacted text. Stdout is the stdio transport.

## 4. Results

- A success result is `createSuccessResponse(data)`: redacted, JSON in one text block.
- When a tool returns `structuredContent`, it must **also** return the same JSON as text, for older clients (the spec says SHOULD). Keep the first text block as the primary payload, because existing clients parse it.
- Add `outputSchema` only once the response shape is stable and you can test it. Once declared, every success must return matching `structuredContent`, because the SDK validates it. Keep output objects open (no `additionalProperties: false`) so adding a field later does not break clients.
- List tools use `createV1ListHandler`: `results`, plus `pagination { pageSize, hasMore, nextBefore, warning? }`. Never hand-roll pagination.
- Large or nested fields (transcripts, snapshots) are left out of list and summary tools and returned by a dedicated `get_*` tool (see `summarizeRunItem`).

## 5. Annotations, title, _meta

- Every tool sets annotations through `src/tools/annotations.ts`: `readOnly(title)`, `creates(title, openWorld?)` or `updates(title)`. Never write a literal annotations object. The spec defaults are unsafe (`destructiveHint: true`, `openWorldHint: true`), so every hint is set explicitly.
- `openWorldHint: true` only when the tool reaches outside Vapi's own domain: dialing a phone, the docs MCP, GitHub skills.
- The SDK shows `title` before `annotations.title`. We currently set the title only through the annotation helpers. Keep the two from drifting apart: if a top-level `title` is added, generate it from the same helper.
- `_meta` keys use a vendor prefix ending in `/` (for example `anthropic/requiresUserInteraction`). Never use a prefix whose second label is `modelcontextprotocol` or `mcp`. Add a key only for a documented client behavior.
- `readOnlyHint` and `write` must agree. In the target shape, read-only mode and toolsets filter on these at registration and fail closed: a tool without `readOnlyHint: true` is excluded from read-only mode.

## 6. Names and descriptions

- **Name.** Use `snake_case` `verb_noun` (`list_calls`, `create_assistant`), limited to `[a-z0-9_]` and at most 64 characters, which fits within the spec's 128-character `[A-Za-z0-9_.-]`. Names are a public contract: never rename one. Add the new name and deprecate the old one instead.
- **Description.** One to three sentences covering:
  1. what it does, in domain words;
  2. when to use it, or which tool comes next ("Reuse the returned assistant ID with create_call");
  3. optionally, the skill to load (`load_skill({"name":"…"})`).
- Keep descriptions under about 500 characters and free of facts that can go stale, such as "up to 10" when the limit is configurable.
- Put rules in the schema (`min`, `max`, `enum`, `format`), not in prose. Field descriptions say what the value is and how to get it, for example "Use pagination.nextBefore to continue."

## 7. Module layout

- `src/tools/<domain>.ts` holds one domain's tools. `src/schemas` holds the zod contracts. `src/transformers` maps between MCP input/output and SDK DTOs. `src/tools/{validation,utils,annotations,list}.ts` are the shared registration path. Tool files hold only definitions and thin handlers.
- Get dependencies (`VapiClient`, fetchers) through the registration arguments. Never create them at module scope, and never read private SDK fields such as `vapiClient._options`. If you need one anyway, isolate it in one adapter with a comment and a test.
- Delete a helper once nothing uses it. Code needed only by tests or examples (such as `parseToolResponse`) belongs in test support, not in the shipped `src/utils`.
- Keep the server factory (`createMcpServer`) free of side effects. Transport startup and `process.exit` belong only in the bin entry.

## 8. Tests that every tool change needs

All of these run in process: `Client` plus `InMemoryTransport.createLinkedPair()`, with a stubbed `VapiClient`.

1. **Catalog snapshot.** `src/__tests__/fixtures/tools-list.json` must change deliberately. Review the diff of the advertised schema, the description and the annotations, and say why it changed in the PR.
2. **Catalog lint** (to add if missing). Check that every tool has a title and all four annotation hints, a valid name, a description within the cap, and an advertised schema that accepts every valid example the zod schema accepts.
3. **Validation feedback.** A bad input returns `isError` with `structuredContent.validationError`, and the API stub is never called.
4. **Execution errors.** An SDK error becomes a `structuredContent.error` with the right `outcome`. Writes send exactly one request.
5. **Redaction.** Secrets in an upstream response or error never reach the result.

## 9. SDK v2 migration path (1.x support ends around late January 2027)

- `@modelcontextprotocol/server` 2.x accepts any `StandardSchemaWithJSON` as `inputSchema`. Replace the `.passthrough().meta()` stand-in with a small adapter:
  - `~standard.jsonSchema.input()` returns the compact summary;
  - `~standard.validate` passes the value through, so our formatter still owns the validation errors (typescript-sdk issue #2879 is still open).

  This is documented and supported.
- Do **not** use `fromJsonSchema(summary)` for this, because it would validate against the pruned schema.
- v2 middleware (`server.server.use('tools/call', …)`) is experimental. Keep the handler wrapper until SEP-3371 lands as a stable API.
- Run the codemod (`npx @modelcontextprotocol/codemod@latest v1-to-v2 .`) as its own PR with no behavior changes, and keep the catalog snapshot identical across it.

## Checklist for a new tool

- [ ] zod input schema in `src/schemas`, every field described, `strictObject` if forwarded to the API
- [ ] registered through the shared path, with annotations from `annotations.ts`
- [ ] `snake_case` verb_noun name, short description that names the next tool
- [ ] handler builds the DTO through a transformer; writes use `prepareWrite`; non-idempotent POSTs disable SDK retries
- [ ] result through `createSuccessResponse` or `createV1ListHandler`; `structuredContent` comes with a text mirror
- [ ] tools-list fixture updated and the diff reviewed; validation, error and redaction tests added

## Known debt (do not copy; fix only in a focused PR)

| Where | Deviation | Rule |
| --- | --- | --- |
| `tools/docs.ts`, `tools/skills.ts` | Call `server.registerTool` directly, and each has its own `knowledgeResult` catch, which returns unredacted `error.message` and no `structuredContent.error`. Validation errors there come from the SDK's stringified ZodError. | 1, 3 |
| `tools/api-schema.ts` | Direct `registerTool` with `.shape`, so it bypasses our validation formatter. Reads private `vapiClient._options`. | 1, 7 |
| `tools/utils.ts` `createErrorResponse` | Branches on `context.tool === 'create_call'`. The recovery text belongs on the tool definition. | 1 |
| `tools/validation.ts` | `write` is inferred from `annotations.readOnlyHint === false` and not declared. | 1, 5 |
| `tools/utils.ts` | Unused helpers: `createParamsSchema`, `createIdParamSchema`, `withErrorHandling`, `withSchemaFiltering`, `filterResponseWithSchema`. | 7 |
| `tools/assistant.ts` | Commented-out `console.log`. `get_assistant` has a local try/catch with logging and a dead `!assistant` check. | 3, 7 |
| `utils/response.ts` | `parseToolResponse` is test and example support but ships in `src`. | 7 |
| `index.ts` | Exports `createMcpServer` from the module that runs `main()` when it loads. | 7 |
| several `list_*` descriptions | "Lists up to 10 …" while `limit` is configurable on some list tools. | 6 |
| all tools | No catalog lint test (titles, hints, name format, description length). | 8 |
