---
name: mcp-tool-patterns
description: Structural rules for tools in the Vapi MCP server. Covers how tools are defined and registered, the advertised and validated input schemas, error and result shapes, annotations, naming, deprecation and removal, and tests. Use when adding, changing or reviewing anything in src/tools, src/schemas or the registration path, when touching registerValidatedTool, McpServer, registerTool or a tools/call handler, or when someone proposes wrapping, patching or subclassing the MCP SDK.
---

# MCP tool patterns

These rules keep every tool the same shape, so the server stays easy to review and easy to keep current with the SDK. They come from the MCP spec, the TypeScript SDK's own docs and issues, and how well-run public servers are built: Sentry, Neon, Supabase, Playwright, Cloudflare, GitHub, and the reference servers. Sources are listed in [references/sources.md](references/sources.md).

The server runs on MCP SDK v2 (`@modelcontextprotocol/server` and `/client`, pinned to exact versions). It speaks both the 2025-11-25 and the 2026-07-28 protocol generations.

Where the code today breaks a rule, the deviation is listed under "Known debt" at the end. **Do not copy a deviation into new code.** Fix one only when your change is already in that code; otherwise leave it for its own PR.

## 1. One way in: every tool goes through `registerValidatedTool`

- Register every tool through `registerValidatedTool` in `src/tools/validation.ts`. Do not call `server.registerTool` directly from a tool file. Tests that build throwaway servers are the only exception.
- `registerValidatedTool` returns the SDK's `RegisteredTool`. Code that needs `update({ enabled })` (for example the legacy knowledge tools) keeps using it.
- Cross-cutting behavior belongs in that one path and nowhere else. Today that is:
  - input validation and removed-parameter checks;
  - dropping host-injected arguments (`HOST_ARGUMENTS`);
  - the error boundary and credential redaction;
  - deprecation notices.
- When a tool needs that behavior to differ, it **declares** it on its definition. Shared code never branches on the tool's name (`if (context.tool === 'create_call')`). The options are:
  - `recovery`: per-status recovery text, as a `ToolRecovery` or a function of the parsed input;
  - `deprecated`: a `ToolDeprecation`;
  - `removedParameters`;
  - `advertisedInputSchema` (section 2).
- Combine behaviors by wrapping the handler: `withX(withY(handler))`, as `withToolErrorHandling` and `withDeprecationNotice` do. SDK maintainers recommend this, and Sentry and Cloudflare build their servers this way.
- Handlers receive `(params, ctx)`, where `ctx` is v2's `ServerContext` (`ToolExtra`). Get cancellation from `ctx.mcpReq.signal` and pass it to every upstream request.
- **Never** do any of the following:
  - monkey-patch `server.registerTool`;
  - subclass `McpServer`;
  - read SDK private state (`_registeredTools`, `_requestHandlers`);
  - replace a method's handler with `server.server.setRequestHandler` on an `McpServer`.

  To act on a request before McpServer's own handler runs, use v2's request middleware: `server.server.use('tools/call', (request, ctx, next) => …)`. It is public API, though marked experimental. It may answer the request itself, transform it, or call `next`, and it works whether it is installed before or after the tools are registered. The SDK is pinned, so an experimental API is an acceptable dependency; a private field is not.
- Choose which tools a connection sees at registration time, from explicit options: `registerAllTools(server, client, { callHealth, legacyKnowledgeTools })`. Change them later with `RegisteredTool.update({ enabled })`; the SDK then sends `list_changed`. Never read environment variables inside `src/tools`. Only the entry point (or the hosted adapter) turns configuration into options.
- Target shape, which we are moving toward: each tool is a data object built with an identity `defineTool({ name, title, description, inputSchema, annotations, recovery?, deprecated?, removedParameters?, handler })` and collected in a registry array. One loop registers all of them. This lets tests and filters read the whole catalog, and it makes the wrapper impossible to bypass. New tool families should be written in this shape once it exists.

## 2. Input schemas: what we validate and what we advertise

**What we validate.** The zod schema is the contract. It is parsed exactly once, inside `registerValidatedTool`, before the handler runs.
- Where the public API defines the shape, import its constraints from the bundled OpenAPI snapshots, not by hand-copying them. See [docs/openapi-validation.md](../../../docs/openapi-validation.md) and `npm run schemas:snapshot`.
- Use `z.strictObject`, so an unknown parameter is rejected with "has no such parameter" and the list of accepted names, rather than silently dropped.
  - Open API payloads (`create_tool`) are the one exception. Their unknown keys are reported against the API contract instead.
- Give every field a `.describe()`.
- Prefer `z.uuid()`, ISO datetime and enums over free strings.

**What we advertise.** `tools/list` shows a compact JSON Schema. By default this is `summarizeInputSchema(z.toJSONSchema(schema, { io: 'input', target: 'draft-07' }))`.
- `advertisedInputSchema` replaces the summary only when the contract is **generated** from the same source as the validator. Today that is `writeContract(...)` for `create_tool` and `update_tool`. Never write or maintain a second JSON Schema by hand.
- The advertised schema may be broader than the validator, but it must never be narrower: anything the validator accepts must also pass the advertised schema.
- Large provider catalogs and recursive API definitions do not go into `tools/list`. Agents fetch them on demand through `read_vapi` (`search_api_schema` / `get_api_schema`).
- The root is `type: "object"` with `properties`.
- Advertise `anyOf`, not `oneOf`, because summarized branches can overlap.
- No `$ref`, `$defs` or `definitions`.
- **The dialect is 2020-12.** SDK v2 labels every input schema `https://json-schema.org/draft/2020-12/schema`, which is also the spec default. The summary is produced with zod's draft-07 target, so it must not contain keywords that mean something different in draft-07: `definitions`, tuple-form `items`, or `dependencies`. Tests compile advertised schemas with `Ajv2020`.
- Be lenient about input without advertising the leniency. Deprecated argument names (such as `assistantId` alongside `id`), JSON-string configs and host arguments (`context`, `llm_model`) are accepted and normalized. Only the canonical form is advertised.

**How the compact schema reaches the SDK.** The SDK has no hook for formatting validation errors ourselves (typescript-sdk #1160 and #2879). So `registerValidatedTool` hands it `z.object({}).passthrough().meta(advertised)`: a schema that describes the input, accepts anything, and leaves the real parse to our callback.
- This works because zod 4 merges `.meta()` keys into the JSON Schema it emits, which v2 reads through zod's `~standard.jsonSchema`.
- Only `registerValidatedTool` may do this. Do not repeat it, extend it, or depend on its side effects (such as the `additionalProperties: {}` that `.passthrough()` adds).
- The SDK-documented form of the same idea is a hand-built `StandardSchemaWithJSON`: `~standard.validate` returns the value unchanged, and `~standard.jsonSchema.input()` returns the advertised schema. Moving to it is a possible clean-up and must leave the catalog unchanged.
- Never use `fromJsonSchema(summary)`, because it would validate input against the pruned schema.

## 3. Errors: tool results for tool failures, protocol errors for protocol failures

Follow the spec (SEP-1303): API failures, bad input and business-rule failures are **tool execution errors**, returned as `{ isError: true, content, structuredContent }`. Unknown and disabled tool names are JSON-RPC `-32602` errors from the SDK.

- **Input validation failure:** `isError` with a `- path: message` list, plus `structuredContent.validationError { code: 'INVALID_ARGUMENTS', tool, issues[], truncated }`.
  - Pick the union branch that matches the supplied `provider` or `type`, and cap the issue list.
  - A removed parameter is an issue naming its replacement. Never accept it silently.
- **Execution failure:** goes through `createErrorResponse`, which returns `structuredContent.error { source, code, status?, outcome, recovery, details?, validation?, validationIssues?, retryAfterMs?, requestId? }`. The text block is the same information in readable form.
- **Upstream 400/422 field issues** are reduced to sanitized `validationIssues`, so the agent can fix the request without us forwarding raw provider text.
- **Writes report `outcome: 'uncertain'`** when the request may have reached Vapi (timeout, 429, 5xx, transport failure). The recovery text then tells the agent to check the resource's state before retrying.
  - Work done before the request is sent goes inside `prepareWrite`, so its failure reports "the write was not attempted".
  - Non-idempotent POSTs (`create_call`, `create_phone_number`, call-placing goal tools) pass `{ maxRetries: 0 }`.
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
  - `ai.vapi/` for our own keys (`ai.vapi/deprecated`, `ai.vapi/removed`, which the hosted server's telemetry reads);
  - another vendor's prefix only for that vendor's documented key (`anthropic/requiresUserInteraction` on tools that place calls or spend money).

  Never use a prefix whose second label is `modelcontextprotocol` or `mcp`.

## 6. Names, descriptions, deprecation and removal

- **Name.** Use `snake_case` `verb_noun` (`list_calls`, `create_assistant`), limited to `[a-z0-9_]` and at most 64 characters. The read-only prefixes (`list_`, `get_`, `read_`, `search_`, `load_`, `ask_`) are what the catalog test uses to expect `readOnlyHint`.
- **Changing names and parameters.** These are public API that clients hard-code in allowlists, prompts and scripts. Never rename or remove anything outright. Change them in stages:
  1. **Rename a tool:** register the new name. Then register the old name with the same schema and handler, plus `deprecated: { replacement, since, removeAfter }`.
  2. **Deprecate a parameter:** wrap its schema in `deprecateParameter`. Callers then get a warning appended to the result.
  3. **Remove after the window** (at least `MIN_DEPRECATION_DAYS`):
     - For a tool, delete the registration and add a tombstone to `removedTools` in `removed-tools.ts`. Delete the tombstone 90 days later. A tombstoned name must not also be registered.
     - For a parameter, delete it from the schema and list it in `removedParameters`.
- **Record every change.** Add an entry to `CHANGELOG.md` under Added, Changed, Deprecated or Removed. The README's "Tool changes and versioning" section defines what counts as breaking.
- **Description.** One to three sentences covering:
  1. what it does, in domain words;
  2. when to use it, or which tool comes next ("Reuse the returned assistant ID with create_call");
  3. optionally, the skill to load: `read_vapi({"mode":"load_skill","name":"…"})`.
- Keep descriptions under about 500 characters. Put rules in the schema (`min`, `max`, `enum`, `format`), not in prose. Long usage material goes in `docs/tools/<tool_name>/usage.md` (see `AGENTS.md`), not in the description.

## 7. Module layout

- `src/tools/<domain>.ts` holds one domain's tools. `src/schemas` holds the zod contracts and OpenAPI snapshots. `src/transformers` maps between MCP input/output and SDK DTOs.
- The shared registration path is `src/tools/{validation,utils,annotations,list,versioning,removed-tools}.ts`. Tool files hold only definitions and thin handlers.
- `src/tools` uses only *types* from `@modelcontextprotocol/server`, so `registerAllTools` works on whatever `McpServer` the host passes in: our stdio entry or the hosted server. Keep it that way: never import a runtime value from `@modelcontextprotocol/server` into `src/tools`, and use `import type` for new imports. Runtime imports from `@modelcontextprotocol/client` (the docs proxy) are fine.
- Get dependencies (`VapiClient`, `PublicSkills`, fetchers) through the registration arguments. Never create them at module scope.
- Never read private fields of other SDKs either. The one exception, `resolveBaseUrl` in `src/client.ts`, shows the pattern for when you must: one adapter function with a comment explaining why. Do not add a second.
- Delete a helper once nothing uses it. Code needed only by tests or examples (such as `parseToolResponse`) belongs in test support, not in the shipped `src/utils`.
- Keep the server factory (`createMcpServer`) free of side effects. `serveStdio`, signal handling and `process.exit` belong only in the bin entry.

## 8. Tests that every tool change needs

Unit tests run in process: `Client` plus `InMemoryTransport`, with a stubbed `VapiClient`. `InMemoryTransport` only speaks the 2025-era protocol, so 2026-07-28 behavior is covered by the stdio suite.

1. **Catalog snapshot.** `src/__tests__/fixtures/tools-list.json` (and `tools-list-call-health.json` for gated tools) must change deliberately. Review the diff of the advertised schema, the description and the annotations, and say why it changed in the PR and in `CHANGELOG.md`.
2. **Catalog checks** in `mcp-tools-list.test.ts` already require a title, `readOnlyHint` matching the name prefix, `destructiveHint` on `update_*`, an explicit `openWorldHint`, and no `$ref` or `$defs`. Extend that test rather than adding a parallel one. Still missing: name format and description length.
3. **Protocol generations.** `npm run test:stdio` runs `mcp-protocol-generations.test.ts`, which:
   - spawns the built server once for each protocol generation;
   - checks the catalog against the frozen v1 snapshot `tools-list-sdk-v1.json`. Only the `$schema` and `execution` differences are allowed.

   Run it for any change to registration or the entry point. Never regenerate `tools-list-sdk-v1.json`: it is the "before" picture.
4. **Validation feedback.** A bad input, an unknown parameter or a removed parameter returns `isError` with `structuredContent.validationError`, and the API stub is never called.
5. **Execution errors.** An SDK error becomes a `structuredContent.error` with the right `outcome` and the tool's declared `recovery`. Writes send exactly one request.
6. **Deprecation and removal.** `tool-versioning.test.ts` covers the deprecation `_meta`, the description prefixes, tombstone results and parameter warnings. Extend it when you deprecate or remove something.
7. **Redaction.** Secrets in an upstream response or error never reach the result.

## 9. Keeping up with the SDK

- Pin `@modelcontextprotocol/server` and `/client` to exact versions, and upgrade them deliberately in their own PR. That PR may change only the advertised catalog's SDK-level fields (such as `$schema`, `execution`, cache fields). It must diff `tools/list` against the frozen snapshot and explain every difference.
- Prefer an SDK-documented API over our own mechanism whenever one appears. Check these open requests when upgrading:
  - typescript-sdk #2879, a validation-error hook. It would retire the passthrough schema.
  - SEP-3371, stable middleware. It would make `server.server.use` non-experimental.
- **Behavior differences the hosted server must handle**, recorded in the AX-100 PRs:
  - unknown and disabled tools are JSON-RPC `-32602` errors;
  - 2026-07-28 list results carry `ttlMs` and `cacheScope`;
  - handler context is `ctx.mcpReq` and `ctx.http`, not v1's `extra`.

## Checklist for a new or changed tool

- [ ] zod input schema in `src/schemas`, built from OpenAPI where the API defines it; every field described; `strictObject`
- [ ] registered through `registerValidatedTool`, with annotations from `annotations.ts` and tool-specific `recovery` declared on the definition
- [ ] `snake_case` verb_noun name, short description that names the next tool
- [ ] handler builds the DTO through a transformer, passes `ctx.mcpReq.signal` upstream; writes use `prepareWrite`; non-idempotent POSTs disable SDK retries
- [ ] result through `createSuccessResponse` or `createV1ListHandler`; `structuredContent` comes with a text mirror
- [ ] renames go through `deprecated`; removals through tombstones or `removedParameters`; `CHANGELOG.md` entry; `docs/tools/<name>/usage.md` and README row per `AGENTS.md`
- [ ] tools-list fixtures updated and the diff reviewed; validation, error, versioning and redaction tests added; `npm run test:stdio` passes

## Known debt (do not copy; fix only in a focused PR)

| Where | Deviation | Rule |
| --- | --- | --- |
| `tools/removed-tools.ts` `interceptRemovedToolCalls` | Reads the private `server.server._requestHandlers` map and replaces `tools/call` with `setRequestHandler`. It must also be called after the tools are registered. Use `server.server.use('tools/call', …)` instead. | 1 |
| `tools/legacy-knowledge.ts` | Its `legacyResult` catch returns error text with no `structuredContent.error`. These are deprecated tools, so the alternative is to let them lapse. | 3 |
| `tools/utils.ts` `createErrorResponse` | Branches on `context.tool === 'create_call'` and `'create_phone_number'`, although per-tool `recovery` exists. | 1 |
| `tools/validation.ts` | `write` is inferred from `annotations.readOnlyHint === false` and not declared. | 1, 5 |
| `tools/utils.ts` | Unused helpers: `createParamsSchema`, `createIdParamSchema`, `withErrorHandling`, `withSchemaFiltering`, `filterResponseWithSchema`. | 7 |
| `tools/assistant.ts` | Commented-out `console.log` in `create_assistant`. `get_assistant` has a local try/catch that logs and rethrows, and a dead `!assistant` check. | 3, 7 |
| `utils/response.ts` | `parseToolResponse` is test and example support but ships in `src`. | 7 |
| `index.ts` | Exports `createMcpServer` from the module that runs `main()` when it loads. | 7 |
| `mcp-tools-list.test.ts` | No check of name format or description length. | 8 |
