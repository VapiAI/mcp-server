# Vapi MCP Server

Build AI voice assistants and phone agents with [Vapi](https://vapi.ai) from any agent or app that speaks the [Model Context Protocol](https://modelcontextprotocol.com/).

## Connect to the hosted server

**You don't need to clone, install or run anything.** Vapi hosts this server for you:

- **URL:** `https://mcp.vapi.ai/mcp` (Streamable HTTP)
- **Header:** `Authorization: Bearer YOUR_VAPI_API_KEY`

Get an API key from the [Vapi dashboard](https://dashboard.vapi.ai/org/api-keys).

👉 **[Step-by-step setup for Codex, Claude Code, Cursor, VS Code, Hermes and Claude Desktop](https://docs.vapi.ai/sdk/mcp-server#connect-your-agent)**

The two most common setups:

**Claude Code**

```bash
export VAPI_API_KEY="YOUR_VAPI_API_KEY"
claude mcp add --transport http --scope user vapi \
  https://mcp.vapi.ai/mcp \
  --header 'Authorization: Bearer ${VAPI_API_KEY}'
```

**Codex**

```bash
export VAPI_API_KEY="YOUR_VAPI_API_KEY"
codex mcp add vapi --url https://mcp.vapi.ai/mcp \
  --bearer-token-env-var VAPI_API_KEY
```

Keep `VAPI_API_KEY` set whenever you launch your agent. Start a new session, then try:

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

---

## Oh, you're still here?

You must want to [leave feedback](#leave-feedback), [run a local server yourself](#run-a-local-server) or [peek under the hood](#peek-under-the-hood). Read on.

### Leave feedback

- **Found a bug or want a tool we don't have?** [Open an issue](https://github.com/VapiAI/mcp-server/issues).
- **Have a question or want to talk it through?** Join the [Vapi Discord](https://discord.gg/v5Ee6FhAZt).
- **Want to fix it yourself?** Pull requests are welcome. See [Development](#development) for how to build and test.

### Run a local server

Run the server on your own machine if your client only supports local stdio servers or you want to try unreleased changes. It uses the same tools as the hosted server.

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

---

## Peek under the hood

### Available Tools

#### Documentation and reference

| Tool | Description | Details |
| --- | --- | --- |
| `read_vapi` | Look up Vapi workflows, source docs, and API shapes | [Modes and examples](docs/tools/read_vapi/usage.md) |

#### Assistants

| Tool | Description |
|------|-------------|
| `list_assistants` | List assistants in pages of up to 10 |
| `get_assistant` | Get a summary by `id`, or request saved API fields such as `model.messages`, `model.maxTokens`, and `artifactPlan.structuredOutputIds` |
| `create_assistant` | Create new assistant |
| `update_assistant` | Update assistant |

#### Calls

| Tool | Description | Details |
| --- | --- | --- |
| `list_calls` | Filter call history | [Filters and pagination](docs/tools/list_calls/usage.md) |
| `get_call` | Get call details | [Select fields](docs/resource-details.md) |
| `create_call` | Start an outbound call immediately or on a schedule | [Assistant prompt variables](docs/tools/create_call/usage.md#variables-in-assistant-prompts) |

#### Phone Numbers

| Tool | Description | Details |
| --- | --- | --- |
| `list_phone_numbers` | List phone numbers and their configured assistant, squad, or workflow IDs in pages of up to 10 | |
| `get_phone_number` | Get phone number details | [Select fields](docs/resource-details.md) |
| `create_phone_number` | Provision a free Vapi-managed US number for inbound calls to a saved assistant | [Provisioning and staging test](docs/tools/create_phone_number/usage.md) |
| `update_phone_number` | Route an existing number's inbound calls to a saved assistant | [Routing and staging test](docs/tools/update_phone_number/usage.md) |

#### Tools (Function Calling)

| Tool | Description | Details |
| --- | --- | --- |
| `list_tools` | List custom tools in pages of up to 10 | |
| `get_tool` | Get tool details | [Select fields](docs/resource-details.md) |
| `create_tool` | Create a tool for a voice assistant | [Configuration and schema lookup](docs/tools/create_tool/usage.md) |
| `update_tool` | Update a saved tool | [Sparse updates](docs/tools/create_tool/usage.md#update-a-saved-tool) |

#### Simulations

| Tool | Description |
| --- | --- |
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
| [`get_simulation_run`](docs/tools/get_simulation_run/usage.md) | Get run status and item summaries |
| `get_simulation_run_item` | Get a full item including transcript and results |

Simulation lists default to 50 results.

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

#### Call Health improvements (early access)

An improvement is a drafted fix for one or more of an assistant's Call Health
issues, as ordered steps to apply. Configuration locks and writing advice are
the rules every draft follows. These 18 tools are listed with the Call Health
tools above, one for each thing the API can do. Improvements are in early
access: an organization without them gets a 403 that links the
[access form](https://docs.vapi.ai/observability/call-health-improvements).

| Tool | Description | Details |
| --- | --- | --- |
| [`create_call_health_improvement`](docs/tools/create_call_health_improvement/usage.md) | Ask for a drafted fix for one or more of an assistant's issues | [Request, read, apply, report](docs/tools/create_call_health_improvement/usage.md) |
| `list_call_health_improvements` | List an assistant's improvements, newest first | |
| `get_call_health_improvement` | Get an improvement and a version in full: cause, fix, risk, questions, steps, result | |
| `create_call_health_improvement_version` | Ask for another draft, with a reason and what should differ | |
| `report_call_health_improvement_steps` | Record steps applied or undone, so calls before and after are compared | |
| `get_call_health_improvement_limits` | Read the two request limits and how much of each is used | |
| [`create_call_health_configuration_lock`](docs/tools/create_call_health_configuration_lock/usage.md) | Add a hard rule about one assistant setting or saved tool | [Locks, advice and attachments](docs/tools/create_call_health_configuration_lock/usage.md) |
| `list_call_health_configuration_locks` | List configuration locks | |
| `get_call_health_configuration_lock` | Get one configuration lock | |
| `delete_call_health_configuration_lock` | Delete a configuration lock for good (detach it first) | |
| `create_call_health_writing_advice` | Add guidance, in words, for the model that writes drafts | |
| `list_call_health_writing_advice` | List writing advice | |
| `get_call_health_writing_advice` | Get one piece of writing advice | |
| `delete_call_health_writing_advice` | Delete writing advice for good (detach it first) | |
| `attach_call_health_constraint` | Put a lock or advice in force for an assistant | |
| `list_call_health_constraint_attachments` | List what is in force, by assistant, lock or advice | |
| `get_call_health_constraint_attachment` | Get one attachment, in force or detached | |
| `detach_call_health_constraint` | Take an attachment out of force | |

Drafting runs in the background: read the version until its state is no longer
`drafting`. Locks and advice do nothing until attached, and bind drafts
requested after that.

#### Deprecated knowledge tools

Existing connections can keep calling these tools during the migration. Use `read_vapi` for new workflows. Each legacy entry in `tools/list` has `ai.vapi/deprecated` metadata and each call includes a migration notice. The earliest removal date is April 9, 2027, subject to the release window and usage review.

| Tool | Replacement mode |
| --- | --- |
| `ask_vapi_docs` | `search_docs` |
| `get_api_schema` | `search_api_schema` or `get_api_schema` |
| `load_skill` | `load_skill` |
| `search_skills` | `search_skills` |

For a local connection with only `read_vapi` for knowledge, set `VAPI_MCP_LEGACY_KNOWLEDGE_TOOLS=false` in the server environment and reconnect. Embedders can pass `{ legacyKnowledgeTools: false }` to `registerAllTools`, for example on a separate endpoint. To change a running server's catalog, call the returned `setLegacyKnowledgeToolsEnabled` function. The SDK emits `notifications/tools/list_changed` to connected clients so those that handle it can refresh.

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

See the [OpenAPI validation guide](docs/openapi-validation.md) for schema snapshots and maintenance, and [repository documentation conventions](AGENTS.md#documentation) when adding tool docs.

### Tool changes and versioning

See [Releasing the package](docs/releases.md) for PR titles, migration notes and publishing.

Tool names, parameters and response contracts are public API. Clients rely on
them in permission allowlists (such as `mcp__vapi__create_call`), saved prompts,
skills and scripts, and MCP has no per-tool version. See [GitHub Releases](https://github.com/VapiAI/mcp-server/releases)
for release notes and [CHANGELOG.md](CHANGELOG.md) for earlier tool changes.

**Breaking changes** include removing or renaming a tool or parameter, making
an optional parameter required, narrowing accepted values, and changing what a
parameter means. Removing or renaming a returned field, changing its type or
meaning, or changing the default response shape is also breaking.

Adding a tool, adding an optional parameter or loosening a constraint is not
breaking.

**Version bumps** depend on the public contract. Below 1.0, a breaking release
bumps the minor version (for example, 0.4.x to 0.5.0). Other releases bump the
patch version. From 1.0 on, a breaking release bumps the major version.

Deprecate a tool or parameter before removing it. For a rename, add the new name
and keep the old name working with a deprecation notice. Keep it working for at
least 90 days from the npm release that first marks it. Record the deprecation
and removal in the release notes.

For response changes, preserve the existing default where practical. An
opt-in response or a replacement tool can give callers time to migrate. When
the default has to change, explain the change and migration path in the
release notes and use the breaking version bump.

---

## References

- [Vapi Documentation](https://docs.vapi.ai)
- [Vapi Dashboard](https://dashboard.vapi.ai)
- [Vapi Remote MCP Server](https://mcp.vapi.ai/)
- [Model Context Protocol](https://modelcontextprotocol.com/)
