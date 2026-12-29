# Tuned Fern MCP with 22 tools

This experiment preserves the topic-based Fern candidate from the December MCPJam benchmark. It uses the public API snapshot from [#114](https://app.graphite.com/github/pr/VapiAI/mcp-server/114) with the later single-record preview fixes. [#131](https://app.graphite.com/github/pr/VapiAI/mcp-server/131) tests a separate three-tool configuration.

**Run only with a disposable fixture.** This historical catalog includes campaigns, outbound calls and destructive operations. Its instructions cannot enforce a confirmation step or an AI disclosure. The [local launcher](mcpjam-candidate.mjs) maps the evaluation proxy's temporary credentials and rejects fetch requests outside its loopback origin. Never supply production credentials.

## Review the design

[The generator configuration](fern/sdk-config.yml) groups endpoints into 17 topic tools, including assistants, calls and squads. [Dispatch values](dispatch.yml) let the model select an action inside a topic. A standalone `query_analytics` and four custom tools bring the total to 22.

| Source | Behavior |
| --- | --- |
| [update_resource](custom-src/tools/update_resource.ts) | Read current state, merge nested changes, edit text and lists, and preview a patch with a dry run. Concurrent updates can still race. |
| [copy_resource](custom-src/tools/copy_resource.ts) | Create a copy from a saved resource and requested overrides. |
| [read_fields](custom-src/tools/read_fields.ts) | Fetch selected fields in full, including fields omitted from previews. |
| [search_calls](custom-src/tools/search_calls.ts) | Find transcript matches without returning every full call. |
| [Response hooks](custom-src/hooks.ts) | Restrict the upstream origin and compact both lists and individual records. |
| [Shared helpers](custom-src/lib/vapi.ts) | Handle resource paths, requests and field access. [The bundler](bundle-custom.mjs) inlines these helpers because Fern bundles tools individually. |

## Reproduce the generator inputs

Use Node 24 and a full Git checkout. From the repository root, run the following commands. Fetching the historical PR is only necessary if its commit is missing locally.

```sh
git fetch origin refs/pull/114/head
npm ci --ignore-scripts
cd experiments/fern-22-tools
./prepare.sh
```

[prepare.sh](prepare.sh) extracts the pinned spec, overrides and synthetic test data at `1aae747`. It combines the parameter descriptions, array and recursion fixes, schema reductions and dispatch values into one overlay. The reductions relax nested validation. Edit the checked-in sources and rerun preparation to rebuild the ignored inputs.

## Generate and test

In a disposable checkout, set your organization in `fern/fern.config.json` and sign in to Fern. Keep that change local. Generation sends the prepared definition and custom code to Fern and requests a zip. It does not deploy the result.

```sh
npx --yes fern-api@5.258.0 generate --target mcp --no-prompt --version 1.0.0-repro
unzip -q fern/generated/mcp.zip -d generated
(
  cd generated/project
  npm install --legacy-peer-deps
  npm install --legacy-peer-deps --no-save @fern-api/mcp-tooling@0.0.2
  npm run build
)
node verify-stdio.mjs
node verify-oauth.mjs
```

The generated TypeScript imports tooling types, hence the extra development install. The [stdio test](verify-stdio.mjs) exercises all four custom tools against a loopback fixture. A failed text search and a dry run must leave data unchanged. The [HTTP test](verify-oauth.mjs) invokes the generated Worker with synthetic tokens, signing keys and upstream responses. It verifies audience, scope, role filtering and action-specific denials. Browser sign-in and real token exchange are outside this test.

To use [MCPJam #125](https://app.graphite.com/github/pr/VapiAI/mcp-server/125), set `FERN_CANDIDATE` to the absolute path of this build's executable `mcpjam-candidate.mjs`. From the harness checkout, follow its provider setup and run a synthetic trial. Model usage incurs provider costs.

```sh
npm run eval:mcp -- --model "$MODEL" --candidate "$FERN_CANDIDATE" --cases C02
```
