# Rust v3 preview

The [Rust server](../v3/src/main.rs) runs one stdio process per client. The hosted service and npm package are unchanged. Display is reserved for future work.

## Run locally

Install the published CLI with `npm install -g @vapi-ai/cli@1.0.1` or use the matching native binary. On Unix, cancellation terminates the CLI process group, including the npm launcher and its native child. On Windows, use the native binary for direct cancellation. Use Rust 1.99.1 and Cargo.

```sh
vapi auth login
cd v3
cargo build --locked
cargo test --locked
cargo clippy --locked --all-targets -- -D warnings
```

Set the client's command to the absolute path of `v3/target/debug/vapi-mcp`. Pass a PATH containing `vapi`. For automation, pass `VAPI_TOKEN` through the client environment. Published assistant version reads require that environment variable because the CLI lacks a version endpoint. Use the same API host for both clients. The version read uses `VAPI_BASE_URL` or https://api.vapi.ai. Only configure trusted endpoints. Set `VAPI_MCP_READ_ONLY=true` to hide and deny write and act. Accepted values are `true/false`, `1/0`, `yes/no` and `on/off`, ignoring case. Leaving it unset enables writes. Unknown values prevent startup.

The server checks the CLI version against the reviewed catalog before it loads `vapi --schema` and `vapi --spec` at startup. The [reviewed catalog](../v3/operations.tsv) binds each CLI command to its HTTP method, path, tool and approval requirement. Use the [regenerate skill](../.agents/skills/regenerate/SKILL.md) to review a CLI release. The harness checks fingerprints of request schemas, parameters and security declarations during npm test. Unreviewed rows are unavailable. See the [permission and feature discovery plan](discovery-plan.md). Requests use CLI parameters and JSON on stdin with retries disabled. Preparation, confirmation and submission each have a separate 90-second deadline. A timeout while awaiting approval sends no mutation. CLI output is limited to 16 MiB. After cancellation or timeout verify state before retrying. A submitted action may still complete.

Clients must support MCP form elicitation for paid actions, deletes and simulation cancellations. Configure the host to present approvals to the user. Server checks rely on the host reporting that decision honestly. There is no model-supplied approval flag. The server supports a single-use continuation for protocols without an initialize handshake. Test client compatibility before enabling a hosted deployment.

## Local and hosted authentication

For local stdio, sign in once with `vapi auth login`, then launch the server under the same OS account and CLI profile. The CLI owns PKCE, the browser callback, credential storage and refresh. Leave `VAPI_TOKEN` unset when using that login. The client spawns the MCP executable directly. No MCP HTTP listener or local OAuth application is needed. For SSH, forward loopback ports 8484–8486 and run `vapi auth login --no-browser`. The browser must reach the CLI's callback.

A saved login covers CLI operations. The published-version lookup for calls is the remaining exception. It fails closed without an explicit access token. Avoid mixing credentials across organizations or profiles. The preferred fix is a CLI command for the published assistant version so every request shares one login.

The [local integration test](../experiments/mcp-arch/harness/test/local-auth.test.ts) checks the published CLI's S256 authorization URL and denied callback, then seeds a disposable credential in an isolated store and reads a fixture through stdio. It does not require a production login.

This preview supports local stdio only. A URL-based client needs a separate HTTP server that implements [MCP HTTP authorization](https://modelcontextprotocol.io/specification/latest/basic/authorization).

## Campaign policy

The default catalog blocks all campaign operations, including campaign contacts. Use the default or `VAPI_MCP_CLIENT=anthropic` for Claude. Unknown settings also block campaigns. Only set `VAPI_MCP_CLIENT=standard` in a dedicated process for a known non-Anthropic client. That profile adds campaign reads and individually approved deletes. Creation and editing remain disabled. The policy is set at startup, independent of model arguments.

With CLI 1.0.1 the default profile exposes 112 of 136 CLI operations across 20 resource groups. This count excludes local paging and knowledge operations. It measures catalog coverage, not endpoint conformance.

## Discover operations

Use the model-facing `learn` tool or read the same local references through an MCP client that supports resources. Neither path sends API requests for schema information.

| Resource | Equivalent learn arguments |
| --- | --- |
| `vapi://catalog` | `{"operation":"catalog"}` |
| `vapi://operations/assistants.update` | `{"operation":"schema","params":{"operation":"assistants.update"}}` |
| `vapi://schemas/Server` | `{"operation":"schema","params":{"component":"Server"}}` |

The operation catalog follows the client and read-only policies. Schema components describe public types. They confer no access. Use `params.field` to inspect one property such as `maxDurationSeconds`. Use `params.variant` for a discriminator value such as `function` on `tools.update`. Large references use the same preview and `read` continuation as tool results.

## Make a targeted edit

Pass exactly one edit to `write` with the target ID. Omit `body` and `preserveMessages`.

```json
{"operation":"assistants.update","params":{"id":"ASSISTANT_ID"},"edit":{"appendSystemPrompt":"\nOffer a callback."}}
```

```json
{"operation":"assistants.update","params":{"id":"ASSISTANT_ID"},"edit":{"modelSettings":{"maxTokens":750,"reasoningEffort":"low"}}}
```

```json
{"operation":"tools.update","params":{"id":"TOOL_ID"},"edit":{"functionDescription":"Look up available appointments."}}
```

The server loads the target and sends the edited model or function through the CLI. The agent can leave the original prompt and parameter schema on the server. Appending requires exactly one text system message and refuses an existing suffix. The server rejects sections containing masked values or sensitive fields. The read and update are separate requests. Avoid concurrent edits to the same section and check state after an uncertain outcome. Ordinary body updates keep the API's replacement semantics.

## Handling failures

Check `isError` on the MCP response. Structured failures include `code`, `error` (safe guidance), `outcome` and an optional HTTP `status`. The [error parser](../v3/src/error.rs) uses the CLI exit category and JSON envelope. Local CLI validation and authentication errors do not imply a server response. For recognized validation errors the parser returns the field and constraint. It discards raw diagnostics and limits captured stderr to 64 KiB. If a write has an uncertain outcome, inspect the resource or call history before considering a retry. Writes containing literal redaction placeholders are rejected before submission.

## Reproduce the comparison

This branch includes the v2 candidate, offline fixtures, knowledge snapshot and MCPJam harness from `claude/mcpjam-live-mode` at `f71c89e`. Use Node 22 or newer. The harness pins the published CLI as a dev dependency. Builds run from each candidate directory. If using asdf, ensure Cargo is available from the harness environment.

```sh
cd experiments/mcp-arch/harness
npm ci
npm run smoke
npm run typecheck
npm test
```

The Rust candidate launcher requires a loopback fixture and uses the local knowledge mirror. For offline tests, `KNOWLEDGE_MIRROR_URL` accepts only `http://127.0.0.1:PORT`. Keep live mode off. The [harness guide](../experiments/mcp-arch/harness/README.md) describes provider configuration for `npm run pilot -- --split dev`. Model runs send fixture prompts and tool results to the configured provider and can cost money.

The offline smoke run measured 1,486 model-facing tool tokens for Rust and 14,611 for v2. The scripted W02 case verified an assistant greeting change against fixture state. Separate integration checks exercised discovery, docs, skills, approval and a mock outbound call. The full suite includes scorer controls and v2 tests. A model-driven comparison still needs a configured provider and model. No task success rate is established for this implementation.
