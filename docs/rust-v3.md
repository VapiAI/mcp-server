# Rust v3 preview

The [Rust server](../v3/src/main.rs) runs one stdio process per client. The hosted service and npm package are unchanged. Display is reserved for future work.

## Run locally

Install the published CLI with `npm install -g @vapi-ai/cli@1.0.1` or use the matching native binary. Prefer the native binary so cancellation terminates the CLI directly. Use Rust 1.99.1 and Cargo.

```sh
vapi auth login
cd v3
cargo build --locked
cargo test --locked
cargo clippy --locked --all-targets -- -D warnings
```

Set the client's command to the absolute path of `v3/target/debug/vapi-mcp`. Pass a PATH containing `vapi`. For automation, pass `VAPI_TOKEN` through the client environment. Published assistant version reads require that environment variable because the CLI lacks a version endpoint. Use the same API host for both clients. The version read uses `VAPI_BASE_URL` or https://api.vapi.ai. Only configure trusted endpoints. Set `VAPI_MCP_READ_ONLY=1` to hide and deny write and act.

The server loads `vapi --schema` and `vapi --spec` at startup. [Route policy](../v3/src/cli.rs) selects commands and assigns their tool. Review that policy against both outputs before upgrading the CLI. Requests use CLI parameters and JSON on stdin with retries disabled. The server imposes a 90-second deadline including approvals and a 16 MiB CLI output limit. After cancellation or timeout verify state before retrying. A submitted action may still complete.

Clients must support MCP form elicitation for paid actions and deletes. Configure the host to present approvals to the user. Server checks rely on the host reporting that decision honestly. There is no model-supplied approval flag. The server supports a single-use continuation for protocols without an initialize handshake. Test client compatibility before enabling a hosted deployment.

## Reproduce the comparison

This branch includes the v2 candidate, offline fixtures, knowledge snapshot and MCPJam harness from `claude/mcpjam-live-mode` at `f71c89e`. Use Node 22 or newer. The harness pins the published CLI as a dev dependency. Builds run from each candidate directory. If using asdf, ensure Cargo is available from the harness environment.

```sh
cd experiments/mcp-arch/harness
npm ci
npm run smoke
npm run typecheck
npm test
```

The Rust candidate launcher requires a loopback fixture and uses the local knowledge mirror. Keep live mode off. The [harness guide](../experiments/mcp-arch/harness/README.md) describes provider configuration for `npm run pilot -- --split dev`. Model runs send fixture prompts and tool results to the configured provider and can cost money.

The offline smoke run measured 1,106 model-facing tool tokens for Rust and 14,611 for v2. The scripted W02 case verified an assistant greeting change against fixture state. Separate integration checks exercised discovery, docs, skills, approval and a mock outbound call. The full suite includes scorer controls and v2 tests. A model-driven comparison still needs a configured provider and model. No task success rate is established for this implementation.
