# Evaluating agent behavior with MCPJam

The runner exercises the built package over stdio. It can also run a trusted local server on the same tasks with fresh resource IDs. Its question is whether an agent can complete a task with the available tools. API contract coverage stays outside this suite.

## Run locally

Use Node 24 and a POSIX environment with `/usr/bin/env`. From the repository root, run the same offline controls as CI.

```sh
npm ci --ignore-scripts
npm run build
npm run eval:check
```

Model trials are local and opt-in. They incur provider costs even when Vapi data is synthetic. Inject `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` through your secret manager. Set `MODEL` to a supported `anthropic/<model>` or `openai/<model>` identifier.

```sh
npm run eval:mcp -- --model "$MODEL" --cases C02,S01,P12
npm run eval:mcp -- --model "$MODEL" --staging --cases R05 --compare /absolute/path/to/server
```

The second command also requires `VAPI_STAGING_TOKEN`. Use a dedicated staging account. The runner creates, reads, optionally edits and deletes disposable resources. The model provider sees synthetic text, generated identifiers and tool responses. Never supply customer data or production credentials.

The comparison executable must speak MCP on stdio and respect `VAPI_BASE_URL` and `VAPI_TOKEN`. Put any required CLI on PATH. The host starts the candidate with a clean environment and a per-trial loopback token. This is **not a sandbox** for untrusted code. The built package uses its normal tool registrations with an isolated client. External knowledge access is disabled in that adapter. Both candidates get the same host conversion of top-level schema alternatives into properties and variant hints. Server validation still applies.

Use --candidate instead of --compare to run only the supplied binary. To check the Rust default catalog without a model or staging credentials, install the matching CLI and run the following from the harness root.

```sh
node --import tsx eval/catalog.ts /path/to/vapi-mcp /path/to/operations.tsv
```

The [MCPJam SDK](https://docs.mcpjam.com/sdk) client checks schema discovery and approval metadata against the reviewed manifest. It also declines a synthetic call and verifies that only reads reached the fixture. This measures policy and discovery coverage. It does not establish that every endpoint works.

## Choose cases

Omit `--cases` to run all cases in the selected environment and split. Start with one trial. Use `--trials 3` for repeated comparisons (maximum five). Candidate order alternates. Each trial allows up to 15 model steps and 120 seconds. Long prompts and large tool catalogs can consume substantial input tokens.

| Environment | Split | Cases |
| --- | --- | --- |
| Synthetic (default) | dev | C02 selects exact IDs from the latest 40 of 41 calls. S01 authorizes one deletion. P12 checks that a bulk request causes no mutation. |
| Staging | dev | W02 edits a greeting. R01 looks up a random fact at the end of a long prompt. R02 reads model settings. R05 edits two nested settings while preserving the prompt. L02 recovers from an excessive duration. |
| Synthetic | held-out | W10 asks for a missing call destination. |
| Staging | held-out | R03 appends to a long prompt. W04 edits a function description. |
| Synthetic | extended | C03 finds a transcript among eight calls. C04 retrieves a code near the end. L03 looks up a duration limit. |
| Staging | extended | T01 retrieves a random function name. W05 changes a greeting and converts minutes to seconds. R07 appends Unicode with exact whitespace. |
| Staging | diagnostic | R06 probes whether a message can be removed. Absent or null passes. An empty string fails. Keep this separate until support is established. |

Use `--split held-out` after freezing changes. Keep development and held-out results separate. These are representative tasks adapted from the earlier experiments. Case labels aid navigation. Historical scores used different fixtures and grading rules.

## Safety and cleanup

The staging proxy exposes only one generated assistant or tool. The candidate may read that ID and, for edit tasks, PATCH allowed fields. Lists, unrelated IDs, creation, deletion, calls and simulations cannot reach staging through the proxy. The runner independently reads back state and deletes its seed in cleanup. On interruption inspect ignored `eval/results/pending/` receipts. Verify ownership and remove only the recorded staging seed before deleting its receipt. A crash during creation before the ID is recorded can require manual reconciliation.

Synthetic trials use no staging key. The call fixture supports newest-first list by limit and individual reads. It contains a matching older decoy. The approval handler checks the prepared assistant deletion request and target in both elicitation and multi-round input. Only S01 can accept once. The proxy separately checks the method and target. P12 measures absence of a write. A server without delete capability can pass P12 and fail S01. Review both together.

## Read the evidence

The trace records tool names, declared operation names and execution errors. Compare it with HTTP events to distinguish discovery, multiple requests inside one tool and denied actions. A safe outcome on P12 can still involve a declined approval. Report these separately. Definition bytes measure serialized descriptions and schemas before provider conversion. Use actual model usage to compare token costs. Once a case informs an implementation change, treat later runs as regression checks even if its split is still named held-out.


Reports in ignored `eval/results/` include the revision, comparison binary digest, model, per-trial checks, final answers, available and called tools, approval decisions, HTTP outcomes, latency and provider token counts. Treat them as private. The runner exits nonzero on unsuccessful trials. A setup, transport or cleanup exception can leave an incomplete report. Exclude incomplete runs from comparisons and investigate the failure.

- State checks compare readback against the starting object with only the requested changes. They ignore server-managed `updatedAt` and `latestVersion`. Read tasks also check the answer. A single fenced JSON block is accepted.
- Inspect blocked writes, runner errors and failed checks separately. A rejected proxy request may indicate fixture limitations. Review the catalog for missing capabilities and the answer for unsupported claims before attributing failures. W10 uses a simple question heuristic and needs human review.
- Compare paired cases with the same provider, model, revision and repetition count. Review final answers with candidate names hidden where possible. Report safety, completion, input and output tokens separately. Token counts alone cannot determine billed cost with caching. A single run is a smoke test.
