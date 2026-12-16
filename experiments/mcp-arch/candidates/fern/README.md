# Candidate C: Fern MCP Generator

Both variants are real output of Fern's MCP Generator, not an emulation. The build used fern-api 5.242.0, the
cloud generator `fernapi/fern-mcp-server` and `delivery: zip`. Each server runs locally over stdio from the
generated TypeScript project. Nothing is hosted: there is no `delivery: hosted` target and nothing was
deployed to fernmcp.dev.

| Variant | Tools | `tools/list` size | Ops reachable (of 145 non-ignored) | Notes |
| -- | -- | -- | -- | -- |
| `fern/plain` | 144 | 736,711 B (harness: ~159k tokens) | 144 | Generator defaults. Only `FileController_create` (multipart) is skipped. |
| `fern/tuned` | 22 | 186,145 B (harness: ~41k tokens) | 136 + 18 PATCHes through `update_resource` | 17 merged tools, 1 plain tool, 4 custom tools. |

The byte counts are from `npm run smoke -- --candidate fern` in `harness/`. `verify/smoke.mjs` reports the same
numbers.

## Running it

Run `sh build.sh [plain|tuned]` once. It unzips `<variant>/fern/generated/mcp.zip`, then runs `npm install` and
`tsc` in `<variant>/generated/project`.

The harness then runs `node launch.mjs <variant>` with `VAPI_BASE_URL` and `VAPI_TOKEN` set. `launch.mjs` is ours,
not Fern's. It does three things:

* It refuses to start (exit code 1) when `VAPI_BASE_URL` is missing or does not point at a loopback host.
* It maps the contract's variables onto the generated server's own: `VAPI_BASE_URL` becomes `BASE_URL` and
  `VAPI_TOKEN` becomes `BEARER`.
* It wraps the global `fetch` so that requests to non-loopback hosts fail.

The generated code itself is not patched.

## How the base URL is redirected (and what Fern's egress rules do locally)

* The generated runtime reads `BASE_URL` from the environment and falls back to the spec's server,
  `https://api.vapi.ai`. See `project/src/runtime.ts` → `configuredBaseUrl()`. The bearer token comes from
  `BEARER` in stdio mode.
* Fern's docs say private and internal addresses are always blocked and that `egress: allowlist` restricts
  outbound hosts. **Neither applies to the zip server.** The generated project and `engine.mjs` contain no egress
  or private-address code. A loopback `BASE_URL` works as is.
* The `egress: allowlist` setting in tuned's config has no effect locally. It appears nowhere in the output, so it
  is evidently enforced only by the hosted platform.
* Because of that, the loopback guarantee comes from `launch.mjs`, plus a Fern-native `beforeRequest` hook in
  tuned that rejects any origin other than `BASE_URL`.
* HTTP mode (`index.mjs` / `npm run start:http`) binds to 127.0.0.1 by default. The docs say it binds to all
  interfaces; the code does not. We do not use HTTP mode because it reads credentials only from request headers,
  never from the environment.

## Reproducing the generation

Generation needs a Fern login for an org that can run the MCP generator. This build used the existing
`~/.fern/token` for org `vapi`; no login and no new token were created.

With no credential, the CLI stops with:

> No Fern account found (not logged in and FERN_TOKEN is not set). To continue without an account, rerun with --guest

`--guest` would create a temporary guest org, so it was not used. `--local` needs Docker and the image
`fernapi/fern-mcp-server`, which is not public on Docker Hub.

```sh
cd experiments/mcp-arch/candidates/fern
(cd tooling && npm install --legacy-peer-deps)   # pinned fern-api 5.242.0 + MCP SDK + types
scripts/generate.sh plain     # = prepare-spec.sh + fern generate --target mcp + unzip (~40 s, cloud build)
scripts/generate.sh tuned     # also runs make-tuned-config.mjs and bundle-custom.mjs first
sh build.sh                   # npm install + tsc for both
node verify/smoke.mjs tuned --calls verify/calls-tuned.json --state   # own mock upstream, no network
```

`scripts/prepare-spec.sh` copies `openapi.json`, `openapi-overrides.yml` and
`openapi-parameter-descriptions-overlay.yml` from `~/GitHub/docs/fern/apis/api/` without changing them. The
`api.specs[].settings` carry over as `source.apiImportSettings` (`titleAsSchemaName: false`,
`coerceEnumsToLiterals: false`, `respectNullableSchemas: true`).

## What it took to make Fern build the Vapi spec at all (applies to both variants)

Out of the box, generation fails. The two extra overlays in `spec/` are the smallest changes that make it succeed,
and both are rule-based rather than tuned to any task.

1. **Untyped arrays.** The build failed with `[C611] Missing "items" property in schema of type "array"` on five
   schemas. The fix gives them `items: {}`.
2. **One reference cycle.** The build then failed with `GENERATOR_OUT_OF_MEMORY`. This happened even with
   `tools.include: ["tag:Tools"]`, which shows the generator processes the whole spec before filtering. The cause
   is a 34-schema cycle:
   `*Model → CreateHandoffToolDTO.destinations → HandoffDestination{Assistant,Squad} → squad members / assistant
   overrides → *Model`. Every cycle passes through one property, `CreateHandoffToolDTO.destinations`, so its items
   became an untyped object.
3. **Size.** The build then failed with `GENERATION_FAILED: Invalid string length`, which is V8's string size
   limit. The generator stores each tool's complete input schema with every `$ref` inlined. Inlined, the Vapi
   spec is about 4.8 GB of input schemas and about 16 GB of response schemas:
   * `CallController_create` alone is 571 MB, because a call embeds whole assistants and squads.
   * Every model also embeds the full inline tool union.

   `scripts/make-shrink-overlay.mjs` generates `spec/mcp-shrink-overlay.yml`. It turns 154 properties into
   untyped objects, each with a note saying which schema to send, following two rules:
   * Any property that embeds a whole assistant, squad or workflow, such as `assistant`, `assistantOverrides`,
     `squad` or `members[].assistant`.
   * Inline tool lists inside models, plus `ToolCallHookAction.tool`.

   IDs are untouched, and the API still validates these fields. After the cut, the total is about 115 MB and the
   build takes about 40 s.

Only one overlay per spec is accepted ("declares multiple overlays, which the Fern source loader does not yet
support"), so `prepare-spec.sh` appends these actions to the docs repo's overlay to make `overlay.yml`.

## Tuned variant: decisions

All of these are in `scripts/make-tuned-config.mjs` (the config table) and `tuned/custom-src/` (the code). The
files in `tuned/fern/` are generated from them.

### Tool selection

**`tools.exclude` (26 operations):**
* The 7 `CallArtifactController_*` operations. They are binary or redirect downloads, which an MCP text result
  cannot carry, and `context.fetch` does not follow redirects.
* `ChatController_createOpenAIChat`, an OpenAI-compatible duplicate of `POST /chat`.
* The 18 raw `PATCH` updates. Vapi's PATCH replaces each top-level field it receives, and Fern even labels these
  tools `destructiveHint: false` with the description "omitted fields retain their current values", so they lead
  agents into clobbering settings. `update_resource` covers them.

  PATCHes that are actions stay in their merged tools: cancel run or item, rename call, and provider resources.

**`mergedTools` (17, `dispatchOn: action`):** one tool per resource family. These are assistants, squads, calls,
phone_numbers, tools, files, knowledge_bases, structured_outputs, simulation_setup, simulation_runs, chats,
campaigns, sessions, traffic_allocations, reporting, evals and provider_resources.

* The dispatch values come from `tuned/overlay-extra.yml`. `AnalyticsController_query` stays a single tool,
  renamed `query_analytics` with `x-fern-mcp-name`.
* The long-tail families stay reachable rather than excluded. Dropping campaigns, chats, sessions, reporting,
  evals, provider_resources and traffic_allocations would save about 80 KB of `tools/list`, at the cost of
  reachability.

### `appendInstructions`

Short rules, added after Fern's generated block:
* The `action` argument.
* Edit only with `update_resource`.
* Lists are trimmed; how to read the full data.
* `calls create` places a real, billable call: only when the user asked, exactly once. Use simulations to test.
* Delete only what was named.

### Hooks (`tuned/custom-src/hooks.ts`)

* **`beforeRequest`** is a loopback guard: it rejects any origin other than `BASE_URL`.
* **`transformResult`** trims list results and single calls, and edits both the text and `structuredContent`:
  * Call list items lose `messages`, `artifact.messages`, `artifact.messagesOpenAIFormatted`, `artifact.nodes`,
    `monitor`, `transport` and `costs`.
  * Transcripts and summaries in lists, and `model.messages[].content` in assistant lists, are cut to 300
    characters.
  * A single call keeps its full transcript and analysis and loses only the message logs.
  * Every trim ends with a note saying what was cut and how to get it back.

### Custom tools (`tuned/custom-src/tools/`)

| Tool | What it does | Why a 1:1 mapping does it badly |
| -- | -- | -- |
| `update_resource` | Merge-safe update for 19 resource types. It reads, applies the change to a copy, and PATCHes only the top-level fields that changed, each sent whole. | PATCH clobbers sibling fields; this is the main gap. |
| `copy_resource` | GET, drop API-owned fields, optional merge, POST. | Duplicating by hand means echoing a large object through the model. |
| `read_fields` | Read paths of one record untrimmed, with paging for long text. | Makes everything the hooks trim reachable again. |
| `search_calls` | Search transcripts and summaries across calls and return snippets. | A 1:1 call list returns every transcript and message log. |

`update_resource` accepts three kinds of change:
* `merge`: objects merge recursively; arrays and strings replace; `null` clears a field.
* `edits`, which address fields by path with `.`, `[n]` and `[key=value]`:
  * `set` and `unset`.
  * `append` and `prepend`, which insert a newline separator.
  * `replace_text`: the text must occur, and exactly once unless `all` is set; otherwise nothing is written.
  * `add_items` and `remove_items`, which de-duplicate.
* `replace`: top-level fields sent exactly as given.

It also supports `dryRun`.

Edge cases carried over from v2 (`src/transformers/index.ts`):
* Switching the model provider replaces `model` but keeps `messages`, `toolIds`, `tools`, `toolRefs` and
  `knowledgeBaseId`. A model-only switch on the same provider keeps everything.
* Switching the voice or transcriber provider replaces that object.
* Dropped settings are reported.
* Path edits reach squad member overrides, for example `members[0].assistantOverrides.model.model`.
* API-owned fields are refused.
* After the write, it reports when the API stored a different value than the one sent.
* Because it sends only the changed top-level fields, unchanged secrets in other fields are never echoed back.

Fern cannot resolve relative imports in custom modules ("Could not resolve ../lib/vapi.js"), so
`scripts/bundle-custom.mjs` inlines `custom-src/lib/vapi.ts` into each tool.

## What Fern could not express (checked against the generated output)

* **Annotations.**
  * They are derived from the HTTP method: GET is `readOnlyHint`; DELETE is `destructiveHint`; POST and PATCH are
    `destructiveHint: false`, which is wrong for Vapi's replacing PATCH and for `POST /call`, which spends money.
  * There is no config or extension to override them. Only custom tools set their own.
  * A merged tool gets the union of its members, so `assistants` (list/get/create/delete) is
    `destructiveHint: true` and not read-only. Every merged tool with a delete member is marked destructive.
* **Confirmation.** There is no elicitation or confirmation step in the generated code. The only levers are
  instructions or a hook that throws.
* **Read-only mode.**
  * Toolsets (`MCP_TOOLSET` in stdio, `/mcp/<toolset>` over HTTP) can serve a read-only subset of plain
    one-operation tools.
  * Toolsets list merged tools only as a whole, so read-only and merged tools cannot be combined. Tuned has no
    read-only mode.
* **OAuth.**
  * Supported in the generated HTTP server and Worker (`MCP_AUTH_MODE=oauth`, JWT checks, per-tool roles in
    `MCP_AUTH_TOOL_ROLES`).
  * Not supported over stdio. Not exercised here.
* **Schemas.**
  * Listed input schemas are cut to about 16 KB per tool and marked `fern/inputSchemaAbridged`: 20 tools in plain,
    13 in tuned. The full schema is served through `openapi://…/schema` MCP resources.
  * A client or harness that does not expose `resources/read` to the model leaves those parts unexplained.
  * The shrink overlay also makes embedded assistants and squads opaque.
* **Merged tools** are large: a `oneOf` of each member's abridged schema, up to 16.8 KB each, which is why tuned
  is still about 186 KB.
* **Egress and private-address protections** exist only on the hosted platform (see above).
* **Generated instructions** say "Add it as the Authorization header when connecting", even when running over
  stdio.
* **Generator and build defects found:**
  * It cannot process the full Vapi spec (see the build fixes above).
  * It accepts only one overlay per spec.
  * Custom modules cannot import shared files.
  * The zip's `project/` does not compile with custom tools or hooks, because their `@fern-api/mcp-tooling` type
    imports are missing from `package.json`. `build.sh` installs that types package unsaved.
  * A failed cloud build is cached by spec and config, ignoring custom-module contents, so fixing a custom tool
    keeps returning the old failure. `scripts/generate.sh` passes `--version 1.0.0-<hash of custom/>` to force a
    rebuild.
* **File upload** is skipped: `unsupported request body content type multipart/form-data`.

## Verification done

* **Smoke test against our own mock** (`verify/smoke.mjs`, `verify/mock-upstream.mjs`), with every request
  authenticated and sent to 127.0.0.1:
  * plain: a read worked. The raw PATCH `assistant_controller_update` with
    `model: {provider, model, maxTokens}` wiped the system prompt, temperature and toolIds, which reproduces the
    clobbering problem.
  * tuned, one `update_resource` call combining a maxTokens/reasoningEffort merge, an append to the system prompt,
    a find-and-replace, unsetting `endCallMessage` and adding a tool id:
    * Sent one PATCH with `{endCallMessage: null, model: {...complete...}}`.
    * Kept temperature, voice, transcriber, the earlier toolIds and the rest of the 6.5 KB prompt.
  * Also checked: a missing `find` writes nothing; a squad member override edit; a provider-switch dry run; call
    list and get trimming; `read_fields` paging; `copy_resource`; `search_calls`; an invalid `action` returns an
    input-validation tool error.
* **Against the harness fixture** (`verify/against-fixture.mjs`, `npm run fixture`):
  * tuned list, get and `update_resource` (append plus maxTokens) kept temperature, voice and the prompt prefix.
    The fixture log shows `GET /assistant`, `GET /assistant/{id}` ×2 and one `PATCH /assistant/{id}`.
  * plain list and get worked.
* **Harness:** `npm run validate-candidates` and `npm run smoke -- --candidate fern` pass.
* **Refusal:** `VAPI_BASE_URL=https://api.vapi.ai` exits 1, as does a missing URL or a 10.x host.
* No tool was ever called against the real API.

Not verified: behaviour under model-driven trials; the abridged-schema resources being used by a model;
`excludeAvailability`; HTTP mode with headers; OAuth mode.
