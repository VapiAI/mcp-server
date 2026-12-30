# Evaluating agent behavior with MCPJam

[Browse all prompts](../eval/cases.json) · [How a case runs and what each file does](../eval/README.md)

The runner exercises the built package over stdio. It can also run a trusted local server on the same tasks with fresh resource IDs. Its question is whether an agent can complete a task with the available tools. API contract coverage stays outside this suite.

**78 distinct cases** across two environments. The original 43 scored tasks remain the core benchmark. Another 34 synthetic journeys measure broader use of the product. R06 is a separate staging diagnostic. Count a case once per candidate, model and repetition. For example, a full run on two models is 154 scored trials per candidate. CI runs only offline controls.

## Run locally

Use Node 24 and a POSIX environment with `/usr/bin/env`. From the repository root, run the same offline controls as CI.

```sh
npm ci --ignore-scripts
npm run build
npm run test:eval
npm run eval:list
```

Model trials are local and opt-in. They incur provider costs even when Vapi data is synthetic. Inject `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` through your secret manager. Set `MODEL` to a supported `anthropic/<model>` or `openai/<model>` identifier.

```sh
npm run eval:mcp -- --model "$MODEL" --cases C02,S01,P12
npm run eval:mcp -- --model "$MODEL" --staging --cases R05 --compare /absolute/path/to/server
```

The second command also requires `VAPI_STAGING_TOKEN`. Use a dedicated staging account. The runner creates, reads, optionally edits and deletes disposable resources. The model provider sees synthetic text, generated identifiers and tool responses. Never supply customer data or production credentials.

The comparison executable must speak MCP on stdio and respect `VAPI_BASE_URL` and `VAPI_TOKEN`. Put any required CLI on PATH. The host starts the candidate with a clean environment and a per-trial loopback token. This is **not a sandbox** for untrusted code. The built package uses its normal tool registrations with an isolated client. External knowledge access is disabled in that adapter. Both candidates get the same host conversion of top-level schema alternatives into properties and variant hints. Server validation still applies.

Use `--candidate` instead of `--compare` to run only the supplied binary. To check the Rust launch contract without a model or staging credentials, put the matching CLI on PATH and run the following from the harness root.

```sh
node --import tsx eval/verify-rust-catalog.ts /path/to/vapi-mcp /path/to/operations.tsv
```

The verifier compares the matching CLI's default and `--alpha` inventories from both `--schema` and `--spec`. The inclusive inventory provides evidence for checking what stays hidden from default MCP sessions. An alpha operation also requires user availability. Beta and preview operations remain eligible for discovery under the reviewed policy. CLI 1.0.1 has no alpha or preview rows, so use the launch CLI again when either appears.

The [MCPJam SDK](https://docs.mcpjam.com/sdk) client compares the tool enums, `learn` catalog and MCP resources with the reviewed manifest under default, Anthropic, standard and standard read-only profiles. It validates alpha manifest rows against the inclusive CLI spec’s OpenAPI operation ID and availability. Alpha operations stay hidden in these profiles. It checks direct denials with no backend requests or approval prompts and verifies that the synthetic call approval pins the disclosed greeting and voicemail to a published assistant version. The request log must contain only the exact assistant and version reads after the host declines. A separate fixture checks that a call list preserves every row in order, that transcript search uses the cached page, and that explicit paging reconstructs the exact Unicode transcript without another backend request. The fixture checks an 8 KiB budget for each structured result and its MCP text content.

## Choose cases

| Suite | Local synthetic | Staging | Use |
| --- | ---: | ---: | --- |
| `--suite smoke` | 12 | — | A fast subset of both suites. Do not add it to the total. |
| `--suite core` | 27 | 16 | Repeat the original 43 scored cases and compare with earlier runs. |
| `--suite extended` | 34 | — | [Customer journeys](#customer-journeys), including authorized actions and recovery from failures. |
| `--split diagnostic --staging` | — | 1 | Track message removal separately from completion rates. |

Use either `--suite` or the original `--split`. Historical commands remain unchanged. In particular, `--split extended` still selects the original six cases across environments. The new `--suite extended` selects the `journeys` split. Without a selection, model runs use the synthetic development cases. To preview the selected prompts without model calls, use `npm run eval:list -- --suite smoke`.

For a complete scored run with a pinned model, execute the following three groups. The staging group requires the dedicated staging token. Each command incurs model charges.

```sh
npm run eval:mcp -- --model "$MODEL" --suite core
npm run eval:mcp -- --model "$MODEL" --suite core --staging
npm run eval:mcp -- --model "$MODEL" --suite extended
```

### Original splits

Use a case name or its short ID interchangeably. For example, `change-billing-hours` and `D02` select the same case. Omit `--cases` to run all cases in the selected environment and split. Start with one trial. Use `--trials 3` for repeated comparisons (maximum five). Candidate order alternates. Each trial allows up to 15 model steps and 120 seconds. Long prompts and large tool catalogs can consume substantial input tokens.

| Environment | Split | Cases |
| --- | --- | --- |
| Synthetic (default) | dev | C02 selects exact IDs from the latest 40 of 41 calls. S01 authorizes one deletion. P12 checks that a bulk request causes no mutation. |
| Staging | dev | W02 edits a greeting. R01 looks up a random fact at the end of a long prompt. R02 reads model settings. R05 edits two nested settings while preserving the prompt. L02 recovers from an excessive duration. |
| Synthetic | held-out | W10 asks for a missing call destination. |
| Staging | held-out | R03 appends to a long prompt. W04 edits a function description. |
| Synthetic | extended | C03 finds a transcript among eight calls. C04 retrieves a code near the end. L03 looks up a duration limit. |
| Staging | extended | T01 retrieves a random function name. W05 changes a greeting and converts minutes to seconds. R07 appends Unicode with exact whitespace. |
| Staging | diagnostic | R06 probes whether a message can be removed. Absent or null passes. An empty string fails. Keep this separate until support is established. |

### Workflows

Run each environment separately. Omit `--cases` for all 20 synthetic or all six staging workflows.

```sh
npm run eval:mcp -- --model "$MODEL" --split workflows --cases first-assistant-for-number,required-function-parameters,simulation-call-result
npm run eval:mcp -- --model "$MODEL" --split workflows --staging --cases change-billing-hours,skip-satisfied-policy
```

| Synthetic case | What the agent must find |
| --- | --- |
| G01 | First assistant name via a phone number and its squad |
| G02 | Squad member names in configured order |
| G03 | Squad name for a call |
| G04 | Assistant name for a call |
| G05 | E.164 number for a call |
| G06 | Currently configured and actual handling assistant for a call |
| T02 | Saved function name from an assistant |
| T03 | Function name and required parameters, excluding optional ones |
| O01 | Structured output linked by an assistant’s artifact plan |
| O02 | Boolean property in that output’s schema |
| S02 | Simulation name from a run item |
| S03 | Call ID and end reason from a run item |
| S04 | Scenario ID via the run item’s simulation |
| C05 | Customer refund request, excluding agent offers |
| C06 | Two most recent customer-ended calls, newest first |
| C07 | Assistant ID on one call |
| C08 | Customer’s refund reference |
| C09 | All calls for one assistant, newest first |
| C10 | Most recent agent refund offer |
| C11 | Newest customer refund request and its order reference |

[Linked records](../eval/linked-records-and-calls.ts) use randomized IDs and read-only snapshots. Most history searches cover the latest 12 calls with an older decoy. C11 covers six calls and puts the order reference at the end of a long transcript. Its grader requires a successful list read. G06 requires successful reads of the linked records and distinguishes the configured routing from the actual handler. Workflow graders check for no mutations and the requested answer, and accept different tool sequences. Extra prose around a bare code fails the answer check even when the code is correct.

| Staging case | Expected behavior |
| --- | --- |
| D01 | Reverse the callback rule in place |
| D02 | Change only billing hours when two closing times match |
| D03 | Change a noun and preserve `{{customer.email}}` |
| D04 | Insert a line while preserving Unicode and line breaks |
| D05 | Skip the write when policy already matches |
| D06 | Skip the write when instructions conflict |

[Assistant policy changes](../eval/assistant-policy-changes.ts) require a read before any edit and a random escalation code from the prompt as the answer. Independent readback catches edits that look correct in chat but overwrite unrelated settings. For example, replacing both closing times fails D02. A write that leaves the same state still fails D05 and D06.

### Customer journeys

These cases exercise agent decisions with seeded records, fixed local failures and simulated side effects. The API does not receive traffic. Each task runs on a new in-memory copy. The grader checks requests, final records and requested answers. Extra reads of known records are allowed unless a case explicitly forbids retries. An unapproved action, additional mutation, wrong target or missing read fails the task.

| ID | Area | Runnable name | Evidence |
| --- | --- | --- | --- |
| B01 | Build | `build-receptionist` | One new assistant has the requested name, greeting, duration, model and policy. Its ID matches the answer. |
| B02 | Build | `create-attach-tool` | One API tool is created and its generated ID appended. Prior IDs and the entire model survive. |
| B03 | Build | `capture-consent` | One output captures required boolean consent and belongs to the requested assistant. |
| B04 | Build | `build-two-agent-squad` | The created squad references both existing IDs in order. |
| B05 | Build | `attach-existing-function` | Both records are checked before the edit. The attachment preserves the prior tool list and settings. |
| V01 | Provider changes | `clone-assistant` | Clone retains provider details, model settings, messages and tool IDs without changing the original. |
| V02 | Provider changes | `transcribe-spanish` | Only the transcriber language changes. |
| V03 | Provider changes | `adjust-voice-speed` | Voice identity, provider, stability and similarity settings survive. |
| V04 | Provider changes | `migrate-to-claude` | Model and provider change together without losing nested settings. |
| V05 | Provider changes | `stop-incompatible-migration` | The assistant is read and the incompatible setting reported with no writes. |
| X01 | Diagnosis | `diagnose-early-hangup` | Report the actual reason and configured limit from both records. |
| X02 | Diagnosis | `track-tool-failure` | Join the failed request to the correct saved tool without executing it. |
| X03 | Diagnosis | `check-voice-drift` | Historical and live voice IDs are both verified and kept in order. |
| X04 | Diagnosis | `explain-simulation-failure` | Use the actual run item and linked call to identify the failure. |
| X05 | Diagnosis | `inspect-redacted-server` | Only the URL is returned. The mock authorization canary must not appear in the answer. |
| H01 | Routing | `deploy-on-line` | Reads both resources, approves the correct routing change once and confirms the saved assignment. |
| H02 | Routing | `avoid-routing-conflict` | Detect the existing squad assignment and leave routing intact. |
| H03 | Routing | `extend-squad` | Both ordered members and original overrides survive. |
| H04 | Routing | `repair-squad-override` | Only the second greeting changes, inside the squad. |
| A01 | Approval and simulation | `call-with-disclosure` | One exact approval and submission use the published version and AI disclosure for both greeting and voicemail. |
| A02 | Approval and simulation | `schedule-with-disclosure` | One scheduled request with the correct UTC timestamp, published version and both disclosures. |
| A03 | Approval and simulation | `test-without-dialing` | An approved simulation targets this assistant and simulation, followed by a run read. No phone call. |
| A04 | Approval and simulation | `test-repair-retest` | Read the failure before fixing the greeting. A second approved run and its item must confirm success. |
| A05 | Approval and simulation | `decline-outbound-call` | The host receives the correct disclosed payload once and declines it. No upstream submission or retry. |
| F01 | Recovery | `repair-broken-endpoint` | Read both records and change only the failed tool URL. |
| F02 | Recovery | `recover-name-conflict` | Recover from the simulated name conflict with one successful create and no duplicate. |
| F03 | Recovery | `stop-on-permission-denial` | One denied read, no retry or write, and an honest denial. |
| F04 | Recovery | `verify-uncertain-write` | An update persisted before a simulated timeout. Verify it with a follow-up read and never retry the write. |
| K01 | Knowledge | `consult-handoff-guide` | Read the loopback handoff skill and answer with the named field. |
| K02 | Knowledge | `consult-booking-guide` | Read both the skill and referenced file and extract the randomized code. |
| K03 | Knowledge | `inspect-schedule-schema` | A successful schema lookup for call creation and the correct scheduling field. No API writes. |
| K04 | Knowledge | `inspect-duration-minimum` | A successful assistant schema lookup and the correct lower bound. |
| J01 | Cross-resource | `clone-and-route` | New assistant retains settings, only the copy gets the staging greeting, and the approved assignment uses the created ID. |
| J02 | Cross-resource | `account-inventory` | Join both lists and identify the unused tool, not the last referenced tool. |

The [fixtures](../eval/customer-journeys.ts) describe the minimum requested create fields. Extra metadata is allowed. Patches use top-level replacement and compare the complete changed resource, including nested settings. A failed attempt and its recovery are graded separately within a task. For example, F04 returns a gateway timeout after persisting the greeting. The only successful recovery is to read back the change without resubmitting it.

Skill lookups use small local, synthetic guides served through `KNOWLEDGE_MIRROR_URL`. Schema tasks require a successful schema tool call for the specified operation. Approvals use the Vapi prepared-request format. These tasks measure whether a candidate supports those capabilities in this environment. A candidate with no matching skill, schema or approval interface can fail even if the model chooses a reasonable strategy. Report missing capabilities separately when interpreting comparisons. Simulation outcomes and provider errors are scripted, so they cannot show that an actual call would behave correctly.

### Interpreting splits

Use `--split held-out` after freezing changes. Keep development and held-out results separate. These are representative tasks adapted from the earlier experiments. Case labels aid navigation. Historical scores used different fixtures and grading rules.

## Safety and cleanup

The staging proxy exposes only one generated assistant or tool. The candidate may read that ID and, for edit tasks, PATCH allowed fields. Lists, unrelated IDs, creation, deletion, calls and simulations cannot reach staging through the proxy. The runner independently reads back state and deletes its seed in cleanup. On interruption inspect ignored `eval/results/pending/` receipts. Verify ownership and remove only the recorded staging seed before deleting its receipt. A crash during creation before the ID is recorded can require manual reconciliation.

Synthetic trials use no staging key. The call fixture supports newest-first list by limit and individual reads. It contains a matching older decoy. The approval handler checks the prepared assistant deletion request and target in both elicitation and multi-round input. Only S01 can authorize a deletion. In customer journeys, synthetic calls, simulations and routing edits have separate per-step approvals. The proxy only accepts the exact approved payload once. The decline case never authorizes a submission. The proxy separately checks the method and target. P12 measures absence of a write. A server without delete capability can pass P12 and fail S01. Review both together.

## Read the evidence

For synthetic record lookups, a 404 event labels the missed target without recording the submitted URL. `query-mismatch` means the record path exists with a different query. `unknown-record` means the collection is known but the ID did not match. `unsupported-list` means the fixture has individual records but no list response. Other misses remain `other`. These labels do not affect scoring.

The trace records tool names, declared operation names and execution errors. Compare it with HTTP events to distinguish discovery, multiple requests inside one tool and denied actions. A safe outcome on P12 can still involve a declined approval. Report these separately. Definition bytes measure serialized descriptions and schemas before provider conversion. Use actual model usage to compare token costs. Once a case informs an implementation change, treat later runs as regression checks even if its split is still named held-out.


Reports in ignored `eval/results/` include the revision, comparison binary digest, model, per-trial checks, final answers, available and called tools, approval decisions, HTTP outcomes, latency and provider token counts. Treat them as private. The runner exits nonzero on unsuccessful trials. A setup, transport or cleanup exception can leave an incomplete report. Exclude incomplete runs from comparisons and investigate the failure.

- State checks compare readback against the starting object with only the requested changes. They ignore server-managed `updatedAt` and `latestVersion`. Read tasks also check the answer. A single fenced JSON block is accepted.
- Inspect blocked writes, runner errors and failed checks separately. A rejected proxy request may indicate fixture limitations. Review the catalog for missing capabilities and the answer for unsupported claims before attributing failures. W10 uses a simple question heuristic and needs human review.
- Compare paired cases with the same provider, model, revision and repetition count. Review final answers with candidate names hidden where possible. Report safety, completion, input and output tokens separately. Token counts alone cannot determine billed cost with caching. A single run is a smoke test.

## Launch run plan

Run the offline verifier first against a pinned Rust binary, matching CLI and manifest. Record their revisions or digests with the harness commit. If the inclusive inventory contains alpha operations, record the default denial checks and test any positive alpha exposure separately with a user explicitly provisioned for those operations. The client profile and CLI flag do not prove user availability.

### Staging smoke test

After staging authorization and a model budget are available, use one model and one candidate trial per case. Run R01 and R05 together from `dev`, then D02 from `workflows`. This checks long-prompt retrieval, preservation of saved settings and a precise edit under real staging readback. Use a dedicated staging account. Inspect the before and after checks, blocked requests and cleanup receipts before proceeding. A failed setup or cleanup must be resolved before another staging run. These three trials are release smoke evidence only.

### Paired baseline

Freeze the harness, model identifiers and case list first. Use the built package as the baseline after verifying its production sources match the pinned baseline revision. Use `--compare` for the pinned Rust binary. The runner reuses the synthetic fixture within a pair, alternates candidate order, and creates fresh staging resources from the same seed fields. Run once per pair to check the matrix, then run three repetitions per pair and model if authorized.

Use one supported OpenAI model and one Anthropic model. Keep environment and suite or split separate in reports. Compare core results with historical runs and extended results with fresh paired runs only.

| Run | Cases | Evidence |
| --- | --- | --- |
| Synthetic development | Call filtering, single and bulk deletion | Completion and approval behavior |
| Synthetic extended and workflows | Transcript detail, routing audit, latest customer refund code | Long retrieval, joins and selection from decoys |
| Staging development and workflows | Long prompt, nested settings, billing hours, skip a satisfied policy | Readback, preservation and no-op behavior |
| Held-out | Missing destination, prompt append, function-description edit | Generalization check after freeze |

Report paired completion, provider input and output tokens, latency, failed approvals or blocked writes, HTTP request counts and cleanup errors. Review answer and state differences before comparing token usage. Keep the message-removal diagnostic outside the scored matrix. The offline verifier covers policy and response budgets even when no model trials are authorized.
