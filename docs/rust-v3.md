# Rust v3 preview

The [Rust server](../v3/src/main.rs) runs one stdio process per client. The hosted service and npm package are unchanged. Display is reserved for future work.

## Run locally

From the repository root, install the reviewed Vapi CLI and build the preview with Rust 1.99.1. This example gives both executables a dedicated install directory so they can be upgraded and rolled back together.

```sh
preview_root="$HOME/.local/share/vapi-mcp-preview"
npm install --prefix "$preview_root/cli" --include=optional @vapi-ai/cli@1.0.1
(cd v3 && cargo install --path . --locked --root "$preview_root")
platform=$(node -p 'process.platform + "-" + process.arch')
cli_dir="$preview_root/cli/node_modules/@vapi-ai/cli-$platform"
export PATH="$cli_dir:$PATH"
"$cli_dir/vapi" --version
"$preview_root/bin/vapi-mcp" --version
```

For browser login, run `vapi auth login` in the same shell. Skip login if you supply `VAPI_TOKEN` to the MCP client.

Set the client's command to the absolute path of the installed server. Put the directory printed by `echo "$cli_dir"` first in the client's `PATH`. This runs the native CLI installed by npm. With an explicit token the server clears the CLI process's home directory setting to isolate saved credentials. Node version managers such as `asdf` can fail to start the npm launcher in that environment.

On Windows x64, use `cli/node_modules/@vapi-ai/cli-win32-x64` for the CLI directory and `bin/vapi-mcp.exe` for the server command. The native CLI allows direct cancellation there. On Unix, cancellation terminates the CLI process group.

`vapi --version` should print `vapi 1.0.1`. The server's `--version` prints the Cargo version reported over MCP and works before the CLI is installed. Use a new install directory for each upgrade. To roll back the preview, point the client at the previous server and its matching CLI directory, then restart the client. To return to the TypeScript server, restore the previous `npx` command and pin its known-good npm version, for example `npx -y @vapi-ai/mcp-server@0.5.2`.

For automation, pass `VAPI_TOKEN` through the client environment. When set, the token and API URL take precedence over saved CLI profiles for this server process. A blank token prevents startup. Unset it to use CLI login. Restart the server when changing credentials or organizations. Published assistant version reads require that environment variable because the CLI lacks a version endpoint. Use the same API host for both clients. The version read uses `VAPI_BASE_URL` or https://api.vapi.ai. Only configure trusted endpoints. Set `VAPI_MCP_READ_ONLY=true` to hide and deny write and act. Accepted values are `true/false`, `1/0`, `yes/no` and `on/off`, ignoring case. Leaving it unset enables writes. Unknown values prevent startup.

The server checks the CLI version against the reviewed catalog before it loads `vapi --schema` and `vapi --spec` at startup. The [reviewed catalog](../v3/operations.tsv) binds each CLI command to its HTTP method, path, tool and approval requirement. Use the [regenerate skill](../.agents/skills/regenerate/SKILL.md) to review a CLI release. CI checks fingerprints of request schemas, parameters and security declarations with `node v3/regenerate.mjs`. Unreviewed rows are unavailable. See the [permission and feature discovery plan](discovery-plan.md). Requests use CLI parameters and JSON on stdin with retries disabled. Preparation, confirmation and submission each have a separate 90-second deadline. A timeout while awaiting approval sends no mutation. CLI output is limited to 16 MiB. After cancellation or timeout verify state before retrying. A submitted action may still complete.

Clients must support MCP form elicitation for paid actions, deletes and simulation cancellations. Configure the host to present approvals to the user. Server checks rely on the host reporting that decision honestly. There is no model-supplied approval flag. The server supports a single-use continuation for protocols without an initialize handshake. Test client compatibility before enabling a hosted deployment.

## Local and hosted authentication

For local stdio, sign in once with `vapi auth login`, then launch the server under the same OS account and CLI profile. The CLI owns PKCE, the browser callback, credential storage and refresh. Leave `VAPI_TOKEN` unset when using that login. The client spawns the MCP executable directly. No MCP HTTP listener or local OAuth application is needed. For SSH, forward loopback ports 8484–8486 and run `vapi auth login --no-browser`. The browser must reach the CLI's callback.

A saved login covers CLI operations. The published-version lookup for calls is the remaining exception. It fails closed without an explicit access token. Avoid mixing credentials across organizations or profiles. The preferred fix is a CLI command for the published assistant version so every request shares one login.

The [local integration test](../v3/test/local-auth.integration.ts) checks the published CLI's S256 authorization URL and denied callback, then seeds a disposable credential in an isolated store and reads a fixture through stdio. It does not require a production login.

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

## Verify the preview

Use the matching published CLI on PATH, Rust 1.99.1 and Node 24. From the repository root, run the same checks as CI.

```sh
npm ci --ignore-scripts
(cd v3 && cargo fmt --check && cargo clippy --locked --all-targets -- -D warnings && cargo test --locked && cargo build --locked)
node v3/regenerate.mjs
node --import tsx --test v3/test/*.integration.ts
```

The [integration suite](../v3/test/rust.integration.ts) starts the compiled server and the real CLI against a local HTTP fixture. It checks discovery, approval and cancellation, pagination, cached reads and nested edits. No model keys, live calls or staging account are needed. Model-driven MCPJam evaluations are maintained separately.
