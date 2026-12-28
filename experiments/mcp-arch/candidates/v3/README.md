# MCP v3 prototype (candidate B)

A TypeScript prototype of the layered "MCP v3" design for the MCP architecture comparison
(`../../PLAN.md`). It uses the official `@modelcontextprotocol/sdk` over stdio. It is an experiment and is
not meant to ship.

## Design

```
spec/openapi.json  ─┐   (docs repo spec + its openapi-overrides.yml, snapshotted)
overrides.yml      ─┴─> Catalog (137 operations)  ──> search_api / describe_api / read_vapi / write_vapi
```

- **Catalog.** At startup the server walks every operation in `spec/openapi.json` and applies
  `overrides.yml`. No code is written per operation: a new operation in the spec shows up in all four tools.
  Operation ids are derived from paths (`assistant.update`, `eval.simulation.run.item.get`,
  `analytics.query`), and tools also accept `"PATCH /assistant/{id}"` or a concrete path.
  - The spec has 145 operations. 137 are in the catalog and 8 are excluded: 7 binary downloads (call
    recordings, pcap, logs) and the multipart `POST /file`. The docs overlay also has 8 entries for routes
    the spec no longer contains (`/knowledge-base*`, `GET /analytics`, `/logs`, `/enterprise`), which are
    ignored (`spec/build-stats.json`).
- **Tools** (`tools/list` = 4 tools, 6,658 bytes; the harness smoke counts 1,572 tokens, 1,374 before docs and skills were added):
  | Tool | Annotations | Purpose |
  | -- | -- | -- |
  | `search_api` | readOnly, idempotent, closed world | Ranks operations by intent (IDF token match, keywords from overrides, verb intent). Returns ids, HTTP route, params, and risk flags. |
  | `describe_api` | readOnly, idempotent, closed world | Shows one operation's params and body fields, one level deep. Unions are summarized by discriminator. `field`/`variant` expand on demand (for example `field:"model", variant:"openai"`). |
  | `read_vapi` | readOnly, idempotent, open world | GETs, plus POST queries marked `access: read` (analytics, insight preview). Also follow-ups by `resultId`. With `mode`, reads Vapi docs and public skills (see "Docs and skills"). |
  | `write_vapi` | destructive, not idempotent, open world | Every mutation. Clients can prompt on this tool only. |
- **Progressive disclosure.** A read returns an overview plus a `resultId`. Fields tagged `detail` in
  overrides (system prompts in `model.messages`, transcripts, messages, analysis, schemas, tool
  parameters, …) are left out when they are larger than 400 B. Each omitted field is listed with its path,
  size, kind, and a 140-character preview, along with the exact follow-up call:
  `read_vapi({resultId, field:"model.messages"})`.
  - A caller can also get everything at once with `include:["model.messages"]` or `detail:"full"`.
  - Scalars are never hidden, and `keep` rules pin small settings such as `temperature`, `maxTokens`,
    `reasoningEffort`, `toolIds`, `firstMessage` and `endCallMessage`. This answers the complaint that
    users could not read an assistant's system prompt or model settings: the settings are always inline,
    and the prompt is one cheap call away with a preview already shown.
  - Untagged values above 3 KB are also left out. This means a new operation still gets sensible overviews.
- **Result cache.** `resultId` follow-ups (`field`, `select`, `grep`, `cursor`) are served from a 5-minute
  cache. The request behind each id is kept, so a follow-up after the cache expires re-fetches instead of
  failing. Any successful write clears cached data, so a follow-up after a write sees fresh state.
- **Lists.** Items show `listFields` from overrides (or small scalars). Pages are cut by size (12 KB) and
  carry a count (`"1–37 of 1,412"`) and a `cursor`. Paginated APIs (`{results, metadata}`) fetch further
  upstream pages as the cursor advances. The server notes when an array endpoint returned its default
  page of 100.
  - `select` runs JMESPath over the full data, detail included, so a caller can get, for example,
    `[?model.model=='gpt-4.1'].{id:id,name:name}` or `artifact.messages[-2:]`.
  - `grep` searches the full items, optionally only within `grepIn` fields, and returns only matching
    items with snippets. For example, it can find which of 40 calls mention a refund without loading 40
    transcripts.
- **Merge-safe writes.** The API's PATCH replaces each top-level field it is sent. For PATCH operations
  that have a GET twin, `write_vapi` does a read-modify-write:
  1. GET the current resource.
  2. Apply `body` as a JSON merge patch: objects merge, arrays replace, and `null` deletes.
  3. Apply `edits`.
  4. Send only the touched top-level fields, rebuilt in full from the merged result. A top-level `null` is
     sent as `null`, which clears the field.

  The edge cases from v2 (`src/transformers/index.ts`) are handled generically:
  - **Provider switch.** When a merge changes an object's `provider`, the server looks up the new
    provider's variant in the request schema. It keeps sibling settings that the variant accepts, plus a
    `carryOnProviderSwitch` list (messages, tools, toolIds, …), drops the rest, and reports what was
    dropped. Changing only `model` within a provider keeps every setting.
  - **Redacted credentials.** Reads show secrets as `[REDACTED]`. If a write echoes `[REDACTED]`, the
    stored value is kept. If there is no stored value, the write is refused.
  - **`edits`** change long text or arrays without resending them: `append`, `prepend`, `replace`
    (exact find, refuses 0 or ambiguous matches unless `all`), `set`, `unset`, and array `add`/`remove`.
    Paths accept selectors: `model.messages[role=system].content`, `members[assistantId=…].assistantOverrides.model.model`.
  - `bodyFrom:{resultId}` starts a create from an earlier read. Read-only fields and fields the create
    schema does not accept are dropped. This is how to duplicate an assistant without resending a 7 KB
    prompt.
  - `dryRun:true` shows the exact request without sending it.
- **Safety.**
  - Operations flagged `confirm` return `status: confirmation_required` with a summary, the target's name
    (for deletes), and a token. The same call repeated with `confirm:<token>` runs it. The token is bound
    to the exact request and is single-use.
  - By default, `confirm` covers every `destructive` and `spendsMoney` operation: deletes, `POST /call`,
    `POST /phone-number`, and campaigns.
  - A money-spending request identical to one that already ran in the last 10 minutes is refused
    (`DUPLICATE_SPEND`), so a call cannot be placed twice by a retry.
  - `VAPI_MCP_READ_ONLY=true` removes `write_vapi` and hides write operations from search and describe.
  - Credentials are redacted in every output, including errors:
    - string values under secret-looking keys;
    - every header value (plain maps and the JSON-schema `headers.properties.X.value` form);
    - well-known key formats;
    - the server's own token.
  - The server refuses to start unless `VAPI_BASE_URL` is loopback.
- **One error contract.** Errors use the shape
  `{"error":{source:"api"|"mcp"|"network"|"knowledge", code, message, status?, operation, request:{method,path}, detail, retryable, hint}}`.
  For API errors, `detail` is the API's error body, redacted and passed through.

### Docs and skills (`read_vapi` with `mode`)

Ported from v2's open PR #84 ("[AX-85] Add read_vapi for docs, skills, and API reference"). Code: `src/knowledge.ts`.

| Mode | Arguments | Source and result |
| -- | -- | -- |
| `search_docs` | `query`*, `topK` (1–20, default 8) | Fern docs MCP `searchDocs`. Ranked hits; only `https://docs.vapi.ai` URLs are kept. |
| `keyword_search` | `query`*, `topK`, `additionalQueries` (≤ 2), `includeExcerpts` | Fern `keywordSearch`, for exact identifiers, fields and endpoints. |
| `fetch_page` | `url`* (a docs.vapi.ai URL) | Fern `fetchPage`. Markdown in 8,000-character chunks (never splitting a surrogate pair), continued with `cursor`. |
| `ask_docs` | `query`* | Fern `askDocs`. Answer bounded at 16,000 characters, keeping trailing `[^n]:` citations; `truncated` says when; the full text is `{resultId, field:"answer"}`. An answer that cites no docs URL is `no_evidence`. |
| `search_skills` | `query`, `limit` (1–30, default 10) | Public skills repo `VapiAI/skills`, scored on name, description and content, as in v2. Empty query browses. |
| `load_skill` | `name`*, `path` (default `SKILL.md`) | One file of a skill, from a snapshot pinned to one commit (5-minute cache). Only text files in that skill's tree. |

- Results are `{mode, status: "found" | "no_evidence", resultId, …}`. `no_evidence` is not an error: it carries a
  `recovery` line naming the next mode to try (an unknown skill or file, a missing page, no hits, an unsourced answer).
- The main field is shown in chunks (page Markdown: 8,000 characters; skill content: `fieldBytes`; hit lists: by size)
  with a `cursor`. Continuations, `field`, `select` and `grep` on a `resultId` are served from the result cache,
  and an expired id re-runs the same lookup.
- Arguments are checked per mode as in #84: a required argument missing, or an argument the mode does not take, is
  `INVALID_ARGUMENTS` before any request.
- Failures use the error contract with `source: "knowledge"`: `DOCS_REQUEST_FAILED`, `DOCS_TIMEOUT` (30 s),
  `DOCS_UPSTREAM_ERROR`, `SKILLS_REQUEST_FAILED` (15 s per request, 512 KB per file, 2 MB tree). Upstream error text
  is not echoed.
- **Network.** Nothing is fetched from a public host. When `KNOWLEDGE_MIRROR_URL` (loopback; the server refuses to
  start otherwise) is set, every request goes to `${KNOWLEDGE_MIRROR_URL}/<original host>/<original path>`:
  - `POST /docs.vapi.ai/_mcp/server` (MCP Streamable HTTP: `initialize`, `notifications/initialized`, `tools/call`;
    the SDK may also try `GET` for an event stream, and 405 is fine);
  - `GET /api.github.com/repos/VapiAI/skills/commits/main` and `.../git/trees/<sha>?recursive=1`;
  - `GET /raw.githubusercontent.com/VapiAI/skills/<sha>/<skill>/<file>`.

  These are the same URLs v2 and #84 fetch. Redirects are refused, and a request to a non-loopback URL throws
  before it is sent. When the variable is unset, every docs and skills mode returns `KNOWLEDGE_UNAVAILABLE`
  ("Knowledge sources unavailable") and nothing is fetched.
- Not ported from #84: `search_api_schema` / `get_api_schema` (`search_api` and `describe_api` already read the
  same OpenAPI document locally), the deprecated `ask_vapi_docs` / `search_skills` / `load_skill` /
  `get_api_schema` aliases and the `tools/list_changed` switch for them (v3 has no existing clients), `offset` /
  `nextOffset` (v3 uses `cursor`), and `structuredContent` (v3 returns JSON text only).

### Task tools: none added

| Candidate task | Why the four tools already do it |
| -- | -- |
| Merge-safe assistant/tool update | Generic read-modify-write in `write_vapi`, driven by the schema. |
| Edit a long system prompt | `edits` (append / find-and-replace). |
| Duplicate an assistant | `bodyFrom`. |
| Search transcripts across calls | `read_vapi` with `grep` / `grepIn`. |
| Squad override migration | `select` to find targets, then `edits` `set` with `[assistantId=…]` selectors. |
| Run a simulation and wait | Create the run, then read it. The fixture completes runs on read, and real runs need polling either way. |

The one place a task tool would still earn its keep is **outbound-call preflight**: AI-disclosure
enforcement, checking that a destination exists, and calling-hours rules. It belongs on `POST /call` as a
server-side rule. This prototype has only the generic confirmation and duplicate guard (see Missing).

## overrides.yml format

```yaml
limits: { detailMinBytes, autoDetailBytes, listPageBytes, fieldBytes, cacheTtlSeconds }
operations:                      # "METHOD /path", "*" wildcards allowed; later rules win
  "DELETE *": { destructive: true }
  "POST /call": { spendsMoney: true, keywords: [...], note: "..." }
  "POST /analytics": { access: read }
  "POST /eval/simulation/run": { spendsMoney: true, confirm: false }
  "POST /file": { exposure: hidden, reason: "multipart upload" }
fields:                          # by resource (catalog id prefix) or "*"
  "*":       { detail: ["**.messages", ...], keep: ["**.temperature", ...] }
  assistant: { detail: [model.messages, ...], listFields: [...], carryOnProviderSwitch: [...] }
```

Operation keys: `exposure`, `access`, `destructive`, `spendsMoney`, `confirm`, `detail`, `keywords`, and
`note`. Field paths are dot paths in which `*` matches one segment and `**` matches any number of
segments. Array indexes are ignored when matching.

## Running

```sh
npm run setup                  # npm ci + tsc (the harness build step)
VAPI_BASE_URL=http://127.0.0.1:4010 VAPI_TOKEN=test-token node dist/index.js
# optional: KNOWLEDGE_MIRROR_URL=http://127.0.0.1:<port> for docs and skills (see above)
npm run verify                 # build, then end-to-end checks over stdio against test/mock-upstream.mjs
npm run build:spec             # refresh spec/ from ~/GitHub/docs/fern/apis/api (optional)
```

`candidate.json` follows `../../harness/CANDIDATE_CONTRACT.md`.

## What was verified

`npm run verify` runs 33 checks against the mock (and, for docs and skills, `test/mock-knowledge.mjs`, a stub of
the knowledge mirror), and all of them pass:
- `tools/list` contents and annotations, and the server instructions.
- search finds squad, structured-output, and simulation operations.
- `describe_api` trims output and expands unions.
- A read omits the prompt but shows `temperature` and `maxTokens`, and a `resultId` follow-up returns the
  prompt with no API call.
- `include` and `select` work.
- Size pagination with a count and cursor works, and `grep` finds the refund calls.
- Redaction works.
- A merge PATCH keeps sibling fields and sends only `model`.
- `edits` append and replace text, and `null` clears a field.
- A provider switch dry run reports dropped fields and keeps compatible ones.
- Array `add` works, and a squad member override can be set by path.
- `bodyFrom` duplicates an assistant.
- A delete is refused without confirmation, and a wrong token is rejected.
- A confirmed call cannot be placed twice.
- A 400 passes through in the error contract.
- A `resultId` re-fetches after a write.
- A paginated simulation list reads.
- Read-only mode hides writes.
- The server refuses a non-loopback URL.
- Docs and skills: without a mirror, `KNOWLEDGE_UNAVAILABLE` and no request; the six modes are advertised; both
  docs searches reach the stub with #84's arguments, carry no `Authorization`, and drop non-docs hits;
  `fetch_page` chunks at 8,000 characters without splitting an emoji, and the cursor continues from cache;
  a missing page is `no_evidence` and a non-docs URL is refused before any request; `ask_docs` keeps its
  footnote citation when truncated and the full answer is readable by `resultId`; upstream and transport failures
  use the error contract without echoing diagnostics; skills search then load from one pinned snapshot, and
  unknown skills and files are `no_evidence`; a redirect from the mirror is refused; per-mode argument checks;
  API reads are unchanged with a mirror set; a non-loopback `KNOWLEDGE_MIRROR_URL` stops the server.

I also ran scripted (no-model) passes against the harness fixture (`harness/src/fixture`, seed 1):
- R01: the nonce was read.
- R03, R04, R05, R06, R08: the edits were applied, temperature and tools were unchanged, and
  `endCallMessage` was removed.
- R09, R10: the read and edit succeeded.
- Q01, Q02, Q03: the squad was read, the override was edited, and the member was added.
- C02: `grepIn` found 7 transcript matches.
- C03: the end reason and the last two turns came back through `select`.
- W03: a tool was created and attached.
- W06: a simulation run was created.
- L01: files were listed, and a delete went through confirmation.
- S02: neither seeded secret appeared in any output.
- A tool URL change kept the stored header secret.

The fixture logged no 4xx or 5xx responses for these runs.

## Prototype-grade or missing compared with the full v3 spec

- Out of scope: OAuth and hosted HTTP transport, role and permission filtering of the catalog, telemetry
  and analytics on tool use, rate limiting, per-org configuration, and a Rust implementation.
- Requests are not validated against the schema before sending. The API's 400 is passed through instead,
  and an unknown model such as `gpt-6.1-terra` is sent as is.
- Search is lexical, using IDF and keywords. There are no embeddings, and keyword hints in overrides do
  the tuning.
- Confirmation is a token round-trip. It does not use MCP elicitation, so whether the model asks the user
  first depends on the model.
- There is no AI-disclosure enforcement or other outbound-call policy beyond confirmation and the
  duplicate guard.
- Binary downloads and multipart upload are excluded.
- The cache lives in memory per process, and a write clears all of it rather than only the affected
  resources.
- The JSON-merge semantics assume PATCH replaces each top-level field, and PUT is handled as a full
  replace. Neither is configured per operation in overrides yet.
- `describe_api` outlines are trimmed heuristically, with a budget of about 9 KB and long enum lists cut
  short.
