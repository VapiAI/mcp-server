# Sources (checked 2026-12-02; repo references rechecked 2026-12-14 against the AX-100 stack)

## Spec and SDK

- MCP spec, tools (2026-07-28): https://modelcontextprotocol.io/specification/2026-07-28/server/tools
  - Tool execution errors vs protocol errors; input validation failures are tool errors (SEP-1303).
  - `structuredContent` SHOULD come with serialized JSON in a TextContent block.
  - Tool names: 1–128 characters from `[A-Za-z0-9_.-]` (SEP-986).
  - Annotation defaults: `readOnlyHint` false, `destructiveHint` true, `idempotentHint` false, `openWorldHint` true.
- MCP spec, `_meta` key rules: https://modelcontextprotocol.io/specification/2026-07-28/basic/index
- TypeScript SDK 1.32.2, `dist/esm/server/mcp.js`:
  - `registerTool` accepts only a zod schema or a raw shape.
  - `tools/list` advertises `toJSONSchema(schema, { io: 'input' })`.
  - A validation failure becomes an `isError` result with a fixed text.
  - No hook exists for any of this.
- Low-level server guidance ("default to McpServer; drop down per method, never per program"): https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/advanced/low-level-server.md
- SDK v2 schema libraries (`StandardSchemaWithJSON`, `fromJsonSchema`, raw shapes deprecated): https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/advanced/schema-libraries.md
- SDK v2 release: `@modelcontextprotocol/server` 2.0.0 on 2026-07-27, 2.4.0 on 2026-10-23. 1.x gets fixes for at least 6 months after the v2 release.
- SDK v2.5.0 `Protocol.use(method, middleware)` (`server.server.use`): public, `@experimental`. The docs say middleware "may answer, transform or refuse" a request, and that it applies even when installed before the handler exists.
- Open SDK requests:
  - typescript-sdk#1160 (validation-failure callback)
  - typescript-sdk#1238 (middleware; maintainers point to handler composition)
  - typescript-sdk#1757 (transform `tools/list`)
  - typescript-sdk#2879 (v2 input validation error hook)
  - typescript-sdk#3248 / SEP-3371 (extension points, accepted 2026-11-28)

## Public servers surveyed

- **Sentry (getsentry/toolkit, packages/mcp-core).**
  - One file per tool with an identity `defineTool`.
  - A single wrapped registration loop.
  - Errors are typed (`UserInputError`, `ConfigurationError`, `ApiError`) and always returned as `isError` text.
  - A metadata test checks hints, description length, titles and `_meta`.
  - Uses a `StandardSchemaWithJSON` override when the advertised schema has to differ.
- **Neon (neondatabase/mcp-server-neon).**
  - `NeonTool` data objects registered in a loop.
  - The listed JSON Schema is generated once and registered with `fromJsonSchema`.
  - Typed errors whose message says whether a retry is safe.
- **Supabase (supabase/mcp).**
  - Tool definitions live apart from their implementations.
  - Feature groups, plus a `readOnlyBehavior` read-only mode.
  - Low-level `Server` whose own `tools/list` and `tools/call` handlers emit `z.toJSONSchema`.
- **Playwright (microsoft/playwright, packages/playwright-core/src/tools).**
  - `defineTool` and `defineTabTool`.
  - Annotations are derived from the tool's `type`.
  - Its own zod parse, returning `z.prettifyError` as `isError`.
- **Cloudflare (cloudflare/mcp-server-cloudflare).**
  - A registration context keeps the raw server private, so tracking cannot be bypassed.
  - Schemas are extended per user (`account_id`).
- **modelcontextprotocol/servers.**
  - `everything`: a config object per tool and `structuredContent`.
  - `filesystem`: reassigns `server.registerTool` to wrap handlers and to remove non-read-only tools in read-only mode. Treat this as a counterexample.
- **GitHub (github/github-mcp-server, Go).**
  - A `ServerTool` inventory with toolsets and a read-only filter.
  - A JSON snapshot per tool schema (`__toolsnaps__`).
- None of the surveyed servers register a stand-in `z.object({}).passthrough().meta(customSchema)`. On SDK v1 the alternatives are a low-level `Server` that owns `tools/list` and `tools/call`; on v2 it is `StandardSchemaWithJSON` or `fromJsonSchema`.
