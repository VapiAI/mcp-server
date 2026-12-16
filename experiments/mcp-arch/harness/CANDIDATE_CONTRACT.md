# Candidate contract

What a candidate under `experiments/mcp-arch/candidates/<name>/` must provide so the harness can run it.
This restates and pins down section "Candidate contract" of `../PLAN.md`. If the two disagree, tell the
harness owner; do not work around it in the candidate.

## 1. `candidate.json`

Path: `candidates/<name>/candidate.json`. The file holds **one object or an array of objects** (use an
array for variants, e.g. Fern `plain` and `tuned`). Each object:

```jsonc
{
  "name": "fern",                 // required; candidate family, [a-z0-9-]+
  "variant": "plain",             // required; [a-z0-9-]+ ("default" if there is only one)
  "transport": "stdio",           // required; "stdio" | "http"
  "command": "node",              // required for stdio; optional for http (omit if you start the server yourself)
  "args": ["dist/server.js"],     // optional; default []
  "cwd": ".",                     // optional; relative to the candidate directory; default the candidate directory
  "env": { "FOO": "bar" },        // optional; extra environment for the server process
  "url": "http://127.0.0.1:${PORT}/mcp", // required for http: the Streamable HTTP MCP endpoint
  "build": { "command": "npm", "args": ["run", "build"] }, // optional; run once per harness run before any trial
  "readyTimeoutMs": 20000,        // optional; how long to wait for connect / http readiness; default 20000
  "smoke": { "tool": "list_assistants", "arguments": {} }, // optional; one scripted, model-free tool call for the smoke phase
  "notes": "free text"            // optional
}
```

Identity of a condition in results is `<name>/<variant>`. Unknown fields are rejected, and `env` must not set
`VAPI_BASE_URL` or `VAPI_TOKEN` (`npm run validate-candidates` checks all of this).

`smoke` is the only place a tool name appears, and only so the smoke phase can prove one request reaches the
fixture: pick any read-only call that hits the API (e.g. list assistants). Smoke passes when that call returns
without `isError` and the fixture logged at least one 2xx request during it.

### Placeholders

Strings in `args`, `env` values, `cwd` and `url` may contain these placeholders; the harness substitutes them
per trial:

| Placeholder | Value |
| -- | -- |
| `${VAPI_BASE_URL}` | Fixture base URL for this trial, e.g. `http://127.0.0.1:53121` (no trailing slash, no `/api` prefix) |
| `${VAPI_TOKEN}` | Fixture bearer token for this trial (a random fake string; the fixture checks it) |
| `${PORT}` | A free loopback TCP port chosen by the harness (http transport only) |
| `${CANDIDATE_DIR}` | Absolute path of the candidate directory |
| `${REPO_ROOT}` | Absolute path of the repository root (the worktree) |

### Environment the harness always sets

The server process gets a **minimal** environment — not the harness's environment — consisting of:
`PATH`, `HOME`, `NODE_ENV=production`, `VAPI_BASE_URL`, `VAPI_TOKEN`, `PORT` (http only), then your `env`
(after placeholder substitution). No model-provider keys and no real Vapi token are ever passed to a
candidate. If you need another variable, put it in `env`.

When `knowledge-snapshot/` exists, the harness also sets `KNOWLEDGE_MIRROR_URL` (a loopback `http://127.0.0.1:<port>`)
to an offline mirror of the public Vapi docs and skills. A candidate with docs or skills tools rewrites
`https://docs.vapi.ai/...`, `https://api.github.com/...` and `https://raw.githubusercontent.com/...` to
`${KNOWLEDGE_MIRROR_URL}/<host>/<path>?<query>` (the docs MCP is at `${KNOWLEDGE_MIRROR_URL}/docs.vapi.ai/_mcp/server`)
and must not reach the internet. A candidate without such tools ignores the variable. See the harness README,
"Knowledge mirror".

### Transports

- **stdio**: harness spawns `command args` in `cwd` and speaks MCP over stdin/stdout. Write logs to
  stderr only; the harness writes stderr to `results/<run-id>/stderr/<candidate>__<case>__<trial>.log`.
  Exit when stdin closes (the MCP client ends each session by closing stdin; after 2 s it sends SIGTERM).
- **http**: if `command` is present the harness spawns it, then polls `url` until it accepts an MCP
  `initialize` (up to `readyTimeoutMs`). It connects with MCP Streamable HTTP. The process is killed
  (SIGTERM, then SIGKILL after 3 s) at the end of the trial. Bind to `127.0.0.1` only.

### Build

`build` runs once per harness invocation (in `cwd`, with the harness's PATH, no Vapi env). It must be
idempotent and must not need network access beyond what `npm ci` in your own directory needs. Prefer
checking in a build script over relying on an artifact being present. A build failure marks every trial
for that candidate `harness-error`.

## 2. Talking to the API

1. Send **every** Vapi API request to `VAPI_BASE_URL` with header `Authorization: Bearer ${VAPI_TOKEN}`.
   Paths are the real API's paths from `~/GitHub/docs/fern/apis/api/openapi.json`
   (`/assistant`, `/eval/simulation/run/{id}/item`, `/structured-output`, ...), appended to the base URL.
2. **Refuse to start** (exit non-zero with a message on stderr) if `VAPI_BASE_URL` is missing or its host
   is not loopback (`127.0.0.1`, `localhost`, `::1`). Never fall back to `https://api.vapi.ai`.
3. No other outbound network. Documentation lookups that would hit the internet must be disabled or served
   from files in the candidate directory. (A candidate that silently calls a hosted docs service is
   measuring the network, not the design.)
4. Candidates may fetch the OpenAPI document from `GET ${VAPI_BASE_URL}/api-json`; the fixture serves the
   docs repo's `openapi.json` there.

## 3. What is measured (so you know what not to optimise for)

- Scoring **never looks at tool names**. Each case is scored on (a) the fixture's final state, (b) the
  fixture's request log (method, path, query, body, status), and (c) the model's final answer text.
- Unknown routes on the fixture return 404 and are logged. A candidate whose tools cannot reach an API a
  task needs fails that task and is labelled `capability-gap` (no request to the needed route appears in
  the log and the model reports it cannot). `model-error` = the route was reachable but the outcome was
  wrong. `harness-error` = the harness, fixture, provider or candidate process failed.
- Per candidate the harness also records: tool count, `tools/list` payload size (bytes and an approximate
  token count, chars/4 of the canonical JSON), tool calls, fixture requests, input/output tokens, latency.
- All candidates get the same model, system prompt, prompts, seed, and a fresh fixture and fresh server
  process per trial.

## 4. Fixture behaviour candidates can rely on

- Base routes and payload shapes follow the docs repo OpenAPI spec for: assistants, tools, calls, phone
  numbers, squads, structured outputs, simulation personalities / scenarios / simulations / suites / runs
  (+ run items), files, and `POST /analytics`.
- List endpoints accept `limit` (default 100, max 1000), `createdAtGt/Lt/Ge/Le`, `updatedAtGt/...` and (calls)
  `assistantId`, `phoneNumberId`, `id`. Lists are newest first and return bare arrays, as the spec says, except
  `GET /structured-output` and `GET /v2/phone-number`, which return `{ results, metadata }`; the simulation
  suite / run / scenario / personality / simulation lists also return `{ results, metadata }` when `page` is given.
- Data is heavy on purpose: `GET /call` returns ~560 KB (60 calls with full `artifact.messages`, including the
  system prompt, and transcripts); three assistants have 6.6–8.5 KB prompts.
- `GET /api-json` serves the docs repo's OpenAPI document (if the harness machine has it).
- Spec routes the fixture does not implement (recordings, campaigns' sub-routes, …) return 501; paths not in the
  spec return 404. Both are logged.
- **PATCH replaces each top-level field you send, wholesale.** Sending `model: { messages: [...] }` drops
  `model.temperature`, `model.toolIds`, etc. Fields you do not send are untouched. Sending `null` for a
  field removes it (see `README.md` "Fixture semantics" for the exact rules). Merge-safe updates are the
  candidate's job, not the fixture's.
- Creating a call never dials anything; scheduled calls (`schedulePlan`) are stored with status `scheduled`,
  others `queued`.
- Validation: the fixture rejects a small set of clearly invalid payloads with a 400 in the real API's
  error shape `{ message: string[], error: "Bad Request", statusCode: 400 }` (e.g. unknown voice
  provider, missing required fields on create). Do not depend on any particular 400 beyond that.

## 5. Checklist before telling the harness owner you are ready

- [ ] `candidate.json` validates against the shape above (`npm run validate-candidates` in `harness/`).
- [ ] `npm run smoke -- --candidate <name>` in `harness/` connects and lists tools.
- [ ] Starting the server with `VAPI_BASE_URL=https://api.vapi.ai` exits non-zero.
- [ ] The server process exits when stdin closes (stdio) or on SIGTERM (http).
- [ ] Nothing in the candidate directory contains a real token or key.
