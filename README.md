# Vapi MCP Server

Build AI voice assistants and phone agents with [Vapi](https://vapi.ai) from any agent or app that speaks the [Model Context Protocol](https://modelcontextprotocol.com/).

## Connect to the hosted server

**You don't need to clone, install or run anything.** Vapi hosts this server for you:

- **URL:** `https://mcp.vapi.ai/mcp` (Streamable HTTP)
- **Sign-in:** use your Vapi account in the browser when your MCP client prompts you.

👉 **[Step-by-step setup for Codex, Claude Code, Cursor, VS Code, Hermes and Claude Desktop](https://docs.vapi.ai/sdk/mcp-server#connect-your-agent)**

The two most common setups:

**Claude Code**

```bash
claude mcp add --transport http --scope user vapi https://mcp.vapi.ai/mcp
```

**Codex**

```bash
codex mcp add vapi --url https://mcp.vapi.ai/mcp
```

Sign in and choose an organization when prompted, then try:

```
List my Vapi assistants.
```

```
I want to build a voice assistant that can schedule appointments.
```

```
Call +1234567890 using my appointment reminder assistant with these details:
- Customer name: Sarah Johnson
- Appointment date: March 25th
- Appointment time: 2:30 PM
```

```
Schedule a call with my support assistant for next Tuesday at 3:00 PM to +1555123456
```

> The legacy SSE endpoint (`https://mcp.vapi.ai/sse`) is deprecated. Move existing remote configurations to `https://mcp.vapi.ai/mcp`.

### Optional: add the Vapi agent skill

The [`skill`](./skill) directory contains reusable instructions for AI coding agents that support Agent Skills. Install it using your host's skill installation process.

For Claude Code:

```bash
mkdir -p ~/.claude/skills/vapi
curl -o ~/.claude/skills/vapi/SKILL.md https://raw.githubusercontent.com/VapiAI/mcp-server/main/skill/SKILL.md
```

### Using Variable Values in Assistant Prompts

The `create_call` action supports passing dynamic variables through `assistantOverrides.variableValues`. Use double curly braces in your assistant's prompts: `{{variableName}}`.

#### Example Prompt with Variables

```
Hello {{customerName}}, this is a reminder about your appointment on {{appointmentDate}} at {{appointmentTime}} with {{doctorName}}.
```

#### Default Variables

These are automatically available (no need to pass):

- `{{now}}` - Current date and time (UTC)
- `{{date}}` - Current date (UTC)
- `{{time}}` - Current time (UTC)
- `{{month}}` - Current month (UTC)
- `{{day}}` - Current day of month (UTC)
- `{{year}}` - Current year (UTC)
- `{{customer.number}}` - Customer's phone number

See [Vapi documentation](https://docs.vapi.ai/assistants/dynamic-variables#default-variables) for advanced date/time formatting.

---

## Oh, you're still here?

You must want to [leave feedback](#leave-feedback), [run a local server yourself](#run-a-local-server) or [peek under the hood](#peek-under-the-hood). Read on.

### Leave feedback

- **Found a bug or want a tool we don't have?** [Open an issue](https://github.com/VapiAI/mcp-server/issues).
- **Have a question or want to talk it through?** Join the [Vapi Discord](https://discord.gg/v5Ee6FhAZt).
- **Want to fix it yourself?** Pull requests are welcome. See [Development](#development) for how to build and test.

### Run a local server

Run the npm package on your own machine over stdio. Use a Vapi API key or configure browser sign-in with your Vapi account.

Configure your MCP client to run:

```text
npx -y @vapi-ai/mcp-server
```

Set `VAPI_TOKEN` to your Vapi API key in the server environment. MCP client configuration formats vary, but the server definition generally looks like this:

```json
{
  "mcpServers": {
    "vapi": {
      "command": "npx",
      "args": ["-y", "@vapi-ai/mcp-server"],
      "env": {
        "VAPI_TOKEN": "<your_vapi_token>"
      }
    }
  }
}
```

For Claude Code:

```bash
claude mcp add -e VAPI_TOKEN=your_vapi_token vapi -- npx -y @vapi-ai/mcp-server
```

For Claude Desktop, add the configuration above to the Claude Desktop configuration file.

To run a build from this repository instead, see [Local Development Config](#local-development-config).

#### Sign in with your Vapi account

Set these variables in the local MCP server’s environment for the OAuth connector you want to use.

| Variable | Value |
| --- | --- |
| `VAPI_OAUTH_ISSUER` | The WorkOS issuer URL for the connector |
| `VAPI_OAUTH_CLIENT_ID` | The public Local MCP OAuth client ID |
| `VAPI_OAUTH_AUDIENCE` | The Vapi API audience the connector can request |
| `VAPI_BASE_URL` | The Vapi API origin to send tool requests to, if using a non-default environment |

Launch the same stdio command with `VAPI_TOKEN` unset. The first tool call that
needs Vapi opens the browser and returns a sign-in link. Finish signing in and
retry the tool. The server refreshes the session while its process is running.
After a restart, the first Vapi tool prompts you to sign in again. An explicit
`VAPI_TOKEN` takes precedence.

### Connect to an OAuth endpoint from a stdio-only client

Run `mcp-remote` as the client’s stdio command. It connects over Streamable HTTP and handles browser sign-in with PKCE and token refresh. Use the hosted URL below or replace it with the OAuth-enabled HTTPS `/mcp` URL supplied by your self-hosted deployment's operator.

```json
{
  "mcpServers": {
    "vapi": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://mcp.vapi.ai/mcp"]
    }
  }
}
```

Clients with native Streamable HTTP OAuth support can connect to the same URL directly.

---

## Peek under the hood

### Available Tools

#### Documentation
| Tool | Description |
|------|-------------|
| `ask_vapi_docs` | Query the Fern docs MCP for current documentation passages and source URLs |

`ask_vapi_docs({"question":"How do assistant hooks work?","topK":8})` forwards to
`searchDocs` at `https://docs.vapi.ai/_mcp/server`. The result preserves Fern's
content, source links and error flag. This endpoint currently returns passages
for the calling agent to synthesize, rather than a generated answer. `topK`
defaults to 8 (maximum 20). Each request owns its MCP connection, supports caller
cancellation, times out after 30 seconds and closes the connection afterwards.

This tool needs outbound HTTPS to the Fern endpoint. It makes no Vapi API calls
and sends no Vapi credentials upstream. Discovery through `tools/list` makes no
network requests; upstream
failures are returned as tool errors. No extra MCP connection is needed. Do not
include secrets or private customer data in docs questions.

#### Assistants
| Tool | Description |
|------|-------------|
| `list_assistants` | List assistants in pages of up to 10 |
| `get_assistant` | Get assistant by ID |
| `create_assistant` | Create new assistant |
| `update_assistant` | Update assistant |

#### Calls
| Tool | Description |
|------|-------------|
| [`list_calls`](src/tools/README.md#list_calls) | Filter call history; default 10, up to 100 per page |
| `get_call` | Get call details |
| `create_call` | Start outbound call (immediate or scheduled) |

#### Phone Numbers
| Tool | Description |
|------|-------------|
| `list_phone_numbers` | List phone numbers and their configured assistant, squad, or workflow IDs in pages of up to 10 |
| `get_phone_number` | Get phone number details |
| [`create_phone_number`](src/tools/README.md#create_phone_number) | Provision a free Vapi-managed US number for inbound calls to a saved assistant |
| [`update_phone_number`](src/tools/README.md#update_phone_number) | Route an existing number's inbound calls to a saved assistant |

#### Tools (Function Calling)
| Tool | Description |
|------|-------------|
| `list_tools` | List custom tools in pages of up to 10 |
| `get_tool` | Get tool details |
| `create_tool` | Create tool for API integration |
| `update_tool` | Update tool |

See the [tool configuration README](src/tools/tool/README.md) for calling examples and schema lookup.

#### Public Skills
| Tool | Description |
|------|-------------|
| `search_skills` | Search public Vapi skills by keywords; omit `query` to browse |
| `load_skill` | Read a skill's `SKILL.md` or a supporting file |

For example, call `search_skills({"query":"simulations"})`, then
`load_skill({"name":"simulations"})`. The load result includes a `files` list;
read a supporting file with `load_skill({"name":"simulations","path":"references/example.md"})`,
using an exact path from that list. Loading returns instructions for the current
task; it does not install skills or run scripts.

Skills come directly from the public [VapiAI/skills](https://github.com/VapiAI/skills)
repository, including experimental skills. Discovery uses its GitHub tree rather
than the proposed skills manifest. Each server caches a commit-pinned snapshot
for five minutes, so file reads within that snapshot use the same revision. Search
matches names, descriptions and instruction text; it returns at most `limit`
results (default 10, maximum 30) and the total match count. `load_skill` returns
one text file at a time, up to 512 KB, with its source URL and revision.

The skills tools need outbound HTTPS to public GitHub. They make no Vapi API
calls and send no Vapi credentials upstream. Discovery through `tools/list` makes
no network requests;
upstream failures are returned as tool errors. No GitHub token is needed for this
public content. GitHub's unauthenticated API rate limits apply.

#### Simulations

| Tool | Description |
|------|-------------|
| `list_simulation_personalities` | List simulated callers |
| `create_simulation_personality` | Create a simulated caller with a tester assistant |
| `list_simulation_scenarios` | List tester scripts and evaluations |
| `create_simulation_scenario` | Create a tester script and evaluations |
| `list_simulations` | List scenario/personality pairs |
| `create_simulation` | Pair a scenario with a personality |
| `list_simulation_suites` | List groups of simulations |
| `create_simulation_suite` | Group simulations into a suite |
| `run_simulations` | Run simulations or suites against an assistant or squad |
| `list_simulation_runs` | List runs and filter by status or target |
| `get_simulation_run` | Get run status and item summaries |
| `get_simulation_run_item` | Get a full item including transcript and results |

The catalog contains 31 tools. Simulation lists default to 50 results.
`get_simulation_run` returns the first 100 item summaries, with API pagination
metadata in `itemsMetadata` and `itemsTruncated: true` when more items exist.
Legacy array responses are also supported. Use `get_simulation_run_item` for
the full details of a known item.

#### Goals and Call Health issues

These 8 tools are off by default. On a local server, set
`VAPI_MCP_CALL_HEALTH=true` to list them. Embedders pass `{ callHealth: true }`
as the third argument of `registerAllTools`. The hosted server does not list
them yet.

| Tool | Description |
|------|-------------|
| `list_goals` | List an assistant's goals and their versions |
| `save_goal` | Create a goal, or replace one at an expected version |
| `get_goal_performance` | Goal pass rate, eligible and excluded counts, daily series, split by assistant version |
| `list_goal_calls` | List calls with their goal outcome and assigned issues |
| `list_call_health_issues` | List an assistant's Call Health issues with counts and daily series |
| `get_call_health_issue` | Get an issue's definition, counts and affected calls |
| `update_call_health_issue` | Resolve, dismiss (with a reason) or restore an issue |
| `get_call_goal_evaluation` | Get one call's goal outcome and its issues |

Time ranges default to the last 14 days; a cursor carries its own range.
`goalId` is optional when the assistant has exactly one goal. Call Health must be
enabled for the assistant; saving its first goal enables it. Goals are available
in the US region only.

### Development

```bash
# Install dependencies
npm install

# Build
npm run build

# Test with MCP inspector
npm run inspector
```

#### Local Development Config

```json
{
  "mcpServers": {
    "vapi-local": {
      "command": "node",
      "args": ["<path>/dist/index.js"],
      "env": {
        "VAPI_TOKEN": "<your_vapi_token>"
      }
    }
  }
}
```

#### Testing

```bash
# Safe default suite (build, mocked execution, contract, and stdio compatibility)
npm test

# Unit tests (mocked public tool execution and catalog contract)
npm run test:unit

# Documentation/tool-catalog consistency lint
npm run test:docs

# Full TypeScript check (production and test code)
npm run typecheck

# Build and run local stdio protocol compatibility tests (no Vapi API calls)
npm run test:stdio

# Pack, install, and launch the package from a clean temporary consumer
npm run test:package

# Live read-only API tests
export VAPI_TOKEN=your_token_here
npm run test:live:readonly

# Live mutating tests (creates and cleans up disposable assistants and tools)
export VAPI_TOKEN=your_test_org_token_here
npm run test:live:mutating
```

To exercise phone routing, set `VAPI_STAGING_TOKEN` to a staging API token,
`VAPI_STAGING_PHONE_NUMBER_ID` to a dedicated staging number routed only to a
saved squad, and `VAPI_STAGING_ASSISTANT_ID` to a saved assistant in the same org.
The test uses `staging-api.vapi.ai`, verifies the assistant route and that the
squad and workflow routes are clear, then restores and verifies the original squad.

```bash
RUN_VAPI_PHONE_ROUTING_TEST=1 npm run test:live:mutating -- -t 'routes a staging phone number'
```

To test provisioning, set `VAPI_STAGING_TOKEN` to a private staging API token,
`VAPI_STAGING_ASSISTANT_ID` to a saved assistant in that org, and
`VAPI_STAGING_PHONE_NUMBER_AREA_CODE` to a three-digit US area code. The test
uses `staging-api.vapi.ai`, verifies the number and its route through MCP, and
releases the number after the test.

```bash
RUN_VAPI_PHONE_NUMBER_TESTS=1 npm run test:live:mutating -- -t 'provisions and reads back a staging Vapi phone number'
```

#### Input validation from OpenAPI

The 23 tools with imported OpenAPI constraints use them through
Zod's experimental `z.fromJSONSchema()`, pinned to Zod 4.6.7. This covers
assistant names/LLMs/voices/transcribers, call schedules and customer numbers,
lookup/update IDs, function parameters, transfer destinations, HTTP methods,
timeouts and retry plans, plus all 12 simulation tools. The four original list
tools have local empty input schemas.

`src/schemas/assistant-openapi.json` is the compact projection for the original
tool surfaces (the filename is retained from the initial assistant cutover). It
records the [public API spec](https://api.vapi.ai/api-json) source SHA-256 and
includes the recursive JSON-schema definitions needed for function parameters
and request bodies. Builds and installs use it without network access. Refresh
explicitly with `npm run schemas:snapshot`, or pass a saved spec with
`npm run schemas:snapshot -- /path/spec.json`.

`src/schemas/simulation-openapi.json` bundles the full simulation DTOs and their
referenced definitions from the same public spec. The same refresh command
updates all three snapshots. Simulation validation includes names, folder paths,
UUIDs, instructions, evaluations, nested tester assistants and structured
outputs. Scenario/suite `additionalFields` are validated after merging, so they
cannot override an API constraint. Large nested assistant and structured-output
objects have compact advertised envelopes; their full API contracts are checked
at runtime. The shared summary projection omits long documentation and recursive
definitions from simulation discovery.

`src/schemas/tool-openapi.json` bundles the API create and update tool request
variants and their referenced schemas. Runtime validation and tool configuration
lookups through `get_api_schema` use this snapshot.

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
Check changes against the SDK's request types and the MCP adapters below. The
public endpoint serves the current API spec, not a spec version tied to the SDK
release, so refreshing does not by itself guarantee compatibility. Keep the
reviewed schema bundled with the release; do not refresh it during installation
or startup.

The adapter documents published contract corrections: overlapping enum/string
`oneOf` alternatives become `anyOf`; duplicate enum values and JavaScript regex
delimiters are removed; the contradictory object/string-enum annotation on
`BackoffPlan.type` is corrected. Provider variants reject undeclared fields.
Spec defaults do not inject request fields; MCP defaults remain separate.
For the original compact assistant tools, variants requiring fields outside
the current interface remain excluded: custom
voice, Neuphonic voice, custom transcriber, Speechmatics transcriber, and custom
LLM. Adding their required fields needs an explicit interface extension.

Accepted transcriber settings vary by provider and may include `language`,
`numerals`, and `keyterm`.
`update_assistant` preserves omitted settings on the current provider and model
when the voice ID also stays the same for voice updates. If the input allows
omitting the model, it stays as-is for a sparse edit. Supplied values such as
`false` and empty arrays override stored settings.

Changing a provider, model (including a version in the model ID), or voice ID
replaces that component's configuration. Instructions, messages, and attached
tools carry over across LLM switches. Other assistant settings can be changed
independently. Before switching, inspect the full current configuration in the
Vapi dashboard or Assistant API and check what the target supports with
`get_api_schema` or `ask_vapi_docs`. Explicitly include supported settings
`update_assistant` accepts, such as `language: "es"` if the target accepts it.
Use the dashboard or API for settings outside the MCP input, such as
pronunciation dictionaries or a dedicated LLM `version` field. Call out
important settings that cannot be retained.

MCP adapters preserve field aliases for assistant and simulation inputs.
Response summaries are transformed MCP representations.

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
there are no usable messages. Generic messages such as `Bad Request` are skipped. Other response body fields are never returned, and
stderr diagnostics keep the status but drop the response body.

`tools/list` advertises a compact input summary derived from the same validators:
field names, basic types, required fields, defaults, and short constraints. It
omits provider/model catalogs, lengthy API documentation, and recursive schema
definitions. The full OpenAPI-derived validator still runs before any API call;
the advertised summary is intentionally broader. The byte limits for the complete
`tools/list` result are 52 KiB by default and 64 KiB with Call Health enabled.
Both include annotations and all nested schemas. See the
[tool configuration guide](src/tools/tool/README.md) for on-demand lookups.

`npm test` includes schema contract tests, independent Ajv parity cases, and
validation-feedback tests. The existing live compatibility
suites cover read-only resources and disposable assistants/custom tools.

---

## References

- [Vapi Documentation](https://docs.vapi.ai)
- [Vapi Dashboard](https://dashboard.vapi.ai)
- [Vapi Remote MCP Server](https://mcp.vapi.ai/)
- [Model Context Protocol](https://modelcontextprotocol.com/)
