# Fern MCP configuration experiment

Can the Fern generator expose the same 112 public API operations as the Rust preview without custom tools or server hooks? The [generator config](fern/sdk-config.yml) uses `tools.include` and `mergedTools` to group 50 reads, 44 writes and 18 actions. The [OpenAPI overlay](fern/overlay.yml) gives each operation its Rust dispatch name. Campaigns are excluded. Fern supplies OpenAPI resources for reference material. There is no separate `learn` tool.

**Use only in an isolated evaluation.** Tool descriptions ask for approval and disclosure. They cannot enforce them. A generated server running with a real API token could place calls or delete resources. The [MCPJam adapter](mcpjam-candidate.mjs) restricts fetch to the local trial proxy and maps its temporary credentials to the generated server's environment. It supplies no tool logic.

## Generate the comparison candidate

Use a disposable copy of this directory. Install Vapi CLI 1.0.1, sign in to Fern and replace `YOUR_ORGANIZATION` in [fern.config.json](fern/fern.config.json) with your Fern organization. Generation sends the public specification to Fern and requests a zip. It does not deploy a server.

```sh
vapi --spec > fern/openapi.json
shasum -a 256 fern/openapi.json
npx --yes fern-api@5.258.0 generate --target mcp --no-prompt --version 1.0.0-repro
unzip -q fern/generated/mcp.zip -d generated
(cd generated/project && npm install --legacy-peer-deps && npm run build)
```

The input SHA-256 was `c399409ce71812402244ee804e613bdaad1773157e2fd13d6f3764fa2345a6a5`. If it differs, review the overlay targets before comparing results. The hosted generator and downloaded dependencies can change independently of the CLI.

## What the overlay changes

- The first five actions add missing array item definitions.
- The next 112 set `x-fern-mcp-dispatch-value` for the selected operations.
- The remaining 158 remove/update pairs simplify nested properties, including embedded assistants and tool definitions. This weakens validation. Generating without these simplifications returned `GENERATOR_OUT_OF_MEMORY` in the original experiment.

## Run a synthetic trial

Set `FERN_CANDIDATE` to the absolute path of this directory's executable `mcpjam-candidate.mjs`. In a separate checkout of [the evaluation harness](https://app.graphite.com/github/pr/VapiAI/mcp-server/125), follow the setup in `docs/mcpjam-evaluations.md`. From that repository root, use the following command with a configured model provider.

```sh
npm run eval:mcp -- --model "$MODEL" --candidate "$FERN_CANDIDATE" --cases C02
```

The model trial incurs provider costs. The synthetic case requires no Vapi account. Keep generated credentials, artifacts, raw answers and logs out of Git. See the PR description for the historical comparison and grading limitations.
