# MCPJam evaluations

**Start with [cases.json](cases.json)** to review what the agent is asked and what counts as success. Each key is a runnable name. Short IDs such as `D02` are stable aliases for comparing past reports. The letters have no effect on execution.

Use `npm run eval:list` from the repository root after installing dependencies to print every ID, name, environment, split and prompt. This requires no keys. For model selection, staging credentials, safety and cleanup, see the [run guide](../docs/mcpjam-evaluations.md).

Use `npm run eval:list -- --suite smoke` for the twelve-case subset. The core suite retains 43 scored tasks across two environments. The extended suite adds 34 isolated journeys. The staging diagnostic remains outside both.

## Trace an extended journey

Open `test-repair-retest` (A04) in [cases.json](cases.json), then find the same name in [customer-journeys.ts](customer-journeys.ts). The model receives a simulation ID and assistant ID. A denied or changed approval blocks submission. The first run reveals its item ID. Reading the failed item reveals the randomized greeting. The model must inspect the assistant, change just that greeting, obtain approval for one retest and read the new item. Answering “passed” without those actions fails.

The fixture defines which records become available after each step. [journey-backend.ts](journey-backend.ts) holds the submitted values in memory and does not return a correct solution to an incorrect edit. [grade-journey.ts](grade-journey.ts) compares actual settings with the intended state independently from the scripted simulation outcomes. This is why an incorrect greeting fails even when a retest returns a simulated pass.

## Follow one case

Search for `change-billing-hours` in [cases.json](cases.json). This is D02. The assistant has two rules that both say 5 PM. Only billing should change to 4 PM.

1. [run-evaluations.ts](run-evaluations.ts) selects the environment and split, then resolves the name or ID. A split is a group of cases to run together.
2. [build-scenarios.ts](build-scenarios.ts) assembles runnable cases. [assistant-policy-changes.ts](assistant-policy-changes.ts) picks up every entry with an `originalPolicy`. It wraps that text in a system prompt with a random escalation code. The expected state uses `replacementPolicy` in the same surrounding text.
3. [trial-api-proxy.ts](trial-api-proxy.ts) creates a disposable staging assistant and verifies its starting state. [case-definitions.ts](case-definitions.ts) substitutes the new ID for `{targetId}`. Only the rendered prompt goes to the model. The expected policy and grading instructions stay in the runner.
4. [mcpjam-client.ts](mcpjam-client.ts) connects to the server over stdio. MCPJam's HostRunner gives the model the tools and executes its choices. The server points at the local proxy, which records requests and restricts access to this trial.
5. [grade-trial.ts](grade-trial.ts) checks the first successful read came before any write, compares an independent readback with the expected state and checks the returned code. Changing both times fails even if the answer sounds right. Extra prose around the code fails the answer check separately.
6. The runner closes the connection and proxy, cleans up the seed and saves the trial in ignored `eval/results/`. A blocked write or runner error takes precedence over the score.

To run this example with a configured provider and staging account, use the following command. It incurs model costs.

```sh
npm run eval:mcp -- --model "$MODEL" --staging --split workflows --cases change-billing-hours
```

## Where to make a change

| File | Responsibility |
| --- | --- |
| [cases.json](cases.json) | All 78 user prompts, names, IDs, environments, splits and human-readable success criteria. Only the named placeholders are substituted. |
| [case-definitions.ts](case-definitions.ts) | Types and the link from a case name to its prompt, ID and split. |
| [build-scenarios.ts](build-scenarios.ts) | Starting data and expected outcomes for the initial 18 tasks, plus the groups below. |
| [customer-journeys.ts](customer-journeys.ts) | Randomized resources, authorized actions, read requirements and expected answers for 34 synthetic journeys. |
| [journey-backend.ts](journey-backend.ts) | Trial-local state, skill mirror, simulated failures and one-use action approvals. |
| [grade-journey.ts](grade-journey.ts) | Compares mutation targets, evidence order, resulting state and answers. |
| [customer-journeys.test.mts](customer-journeys.test.mts) | Scripted completions and counterexamples for every new case, including missing reads and extra writes. |
| [linked-records-and-calls.ts](linked-records-and-calls.ts) | Synthetic phone, squad, tool, simulation and call records. For example, `first-assistant-for-number` links a phone ID to a squad and expects the first member’s name. |
| [assistant-policy-changes.ts](assistant-policy-changes.ts) | Six staging tasks that edit or preserve system prompts. A null replacement means no write is allowed. |
| [grade-trial.ts](grade-trial.ts) | Seed validation, JSON parsing, field comparisons, request evidence and case-specific answer checks. |
| [run-evaluations.ts](run-evaluations.ts) | CLI selection, model loop, paired comparisons, traces, final outcomes and reports. |
| [mcpjam-client.ts](mcpjam-client.ts) | MCPJam client setup, candidate process environment and simulated approval decisions. |
| [normalize-tool-schemas.ts](normalize-tool-schemas.ts) | Converts top-level schema alternatives into a form the model provider accepts. Both candidates get the same conversion. |
| [isolated-package-server.mjs](isolated-package-server.mjs) | Starts the built package's tools with local credentials and restricts fetch to the proxy. A supplied comparison binary runs separately. |
| [trial-api-proxy.ts](trial-api-proxy.ts) | Serves synthetic records or restricts staging requests, reads back state and removes disposable records. |
| [evaluation-harness.test.mts](evaluation-harness.test.mts) | Offline tests of our graders, fixtures, approval rules and package connection. |
| [verify-rust-catalog.ts](verify-rust-catalog.ts) | Optional offline check of a Rust binary’s discovery and direct-call policy against its reviewed manifest. |
| [call-approval-fixture.ts](call-approval-fixture.ts) | Synthetic published assistant and expected pinned call approval. |
| [cli-availability.ts](cli-availability.ts) | Compares default and inclusive CLI inventories with their OpenAPI routes. |
| [reviewed-policies.ts](reviewed-policies.ts) | Validates reviewed policy rows, including alpha maturity and OpenAPI operation IDs. |
| [verify-response-budget.ts](verify-response-budget.ts) | Checks compact call lists, cached search and exact transcript paging with a byte budget. |

## Add a case

Add a named entry to [cases.json](cases.json) and list its ID in the [case guide](../docs/mcpjam-evaluations.md#choose-cases). The `success` text is for reviewers. TypeScript checks actual answers, requests and state. For a policy edit, supply the original and replacement text. For other cases, use the same name in the relevant scenario builder and specify the expected result. Synthetic fixtures stay local. A staging case needs an isolated seed.

Run `npm run build` and `npm run test:eval`. Include a plausible wrong answer or incorrect edit in the tests when adding a grading rule. The [MCPJam workflow](../.github/workflows/mcpjam.yml) runs these offline tests only on pull requests changing this directory, the guide or the workflow itself, or on manual dispatch. It never calls a model or staging.
