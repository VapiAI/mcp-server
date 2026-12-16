> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# Simulations quickstart

> Create a simulation suite for Riley and check whether the conversation reports the requested appointment details.

In about 10 minutes, you'll run an AI tester through an appointment-booking conversation with Riley and get a pass or fail result. You'll also have a reusable simulation suite that you can run again after any change.

## What you'll build

A reusable **simulation suite** that asks an AI tester to book an appointment with Riley, Vapi's appointment-scheduler template assistant. The first criterion checks whether Riley reports the requested date and time with a confirmation number. This is a conversation-only demonstration, not proof that an appointment exists in a calendar.

## Prerequisites

* A [**Vapi account**](https://dashboard.vapi.ai).

You create Riley and the structured output during this quickstart.

> **Warning**
>
> In a suite you build yourself, every tool without a [mock](/observability/simulations-advanced#mock-tool-responses) runs for real. Before running, inspect Riley's tools and use sandbox integrations or mock every tool that could create a booking, send a message, or affect a real customer. Suites that [Composer generates](/composer#generate-tests-for-an-assistant) mock tools that reach external systems by default.

## Build and run a simulation

#### Dashboard

#### Create Riley from the appointment-scheduler template

In the [Vapi Dashboard](https://dashboard.vapi.ai), go to **Assistants**. Open the arrow next to **Create Assistant**, then select **Appointment Scheduler**. Vapi creates Riley immediately.

#### Create a simulation suite

Open **Simulations**, then select **Suites**. Select **Create suite**, give the suite a name, add **Riley** under **Assistants or squads**, then select **Next**.

A suite opens in view mode. To change it, open the suite and select **Edit** in the top-right corner.

![Create a new simulation suite dialog with a suite name and Riley selected under Assistants or squads](/_fern-files/_img/8157a9b86b5e202155b311941a59df2c4f58f0878264ea8bfb323608c1512ae8.webp)

#### Configure the scenario

The suite opens with its first simulation. In the **Scenario** tab, enter `Book an appointment` as the **Scenario name**. Paste the following text into **Intent**:

```text
You are Alex Taylor, calling to book an appointment for January 20, 2027
at 2pm in America/Los_Angeles. Your test email is alex@example.com.
Provide these details when asked. Don't invent other account information.
End the call once you receive a confirmation number.
```

> **Note**
>
> A suite can contain multiple simulations, each with its own scenario and personality. Select **Add simulation** in the suite editor to add another simulation.

![Scenario tab with the Book an appointment scenario name and appointment-booking intent](/_fern-files/_img/1d27ff28b68f96d38f2349029d3c966abc9a8d3944595ef02b7dc7794d2f61f3.webp)

#### Choose a personality

Open the **Personality** tab and select a built-in personality marked **(Default)**. Keep its behavior and advanced settings unchanged for this first simulation.

To customize what the AI tester does and how it behaves, see [**Configure an AI tester**](/observability/simulations-configure-ai-tester).

![Personality tab with the Skeptical Sam default personality selected](/_fern-files/_img/6467f7e72fe97dddf69d32469fc722517e57130f09ff9cd338e0eba53e9ef9a2.webp)

#### Add success criteria

Select **Next**. On the **Success criteria** tab, select **Create structured output** and configure this [**structured output**](/assistants/structured-outputs-quickstart):

| Setting            | Value                                                                                                                                                                                                                                  |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Name**           | `appointment_details_reported`                                                                                                                                                                                                         |
| **Type**           | Boolean                                                                                                                                                                                                                                |
| **Description**    | Return `true` only if Riley tells the caller the appointment is confirmed for January 20, 2027 at 2pm Pacific time and provides a confirmation number. Otherwise return `false`. This checks the reported details, not calendar state. |
| **Comparator**     | `equals (=)`                                                                                                                                                                                                                           |
| **Expected value** | `true`                                                                                                                                                                                                                                 |

> **Note**
>
> You must add at least one structured output before you can run a simulation.

#### Save and run

Select **Save & run**. In **Run suite**, confirm **Riley**, choose a mode, and set **Iterations** to **1**:

#### Chat

Runs without speech generation or transcription, so it is faster and costs less.

#### Voice

Exercises speech, transcription, and turn-taking with a synthetic caller. Listen to the recording to assess the audio experience.

Select **Confirm** to start the run.

![Run suite dialog with Riley selected, Chat mode selected, and Iterations set to 1](/_fern-files/_img/c94f6b4a10d9c07d9fa22995f9eb947ebb31a7f55d7721eea3b48d2ec60689e9.webp)

#### Review results

Wait for the run to move through **queued**, **running**, and **ended**, then select **View results** to see what passed or failed.

To find the run later, open **Simulations**, then select **Runs**. Your run appears with its **Status** and **Simulation result**, along with the suite name, iterations, Riley, and run date. Filter by **time range**, **status**, or **assistant or squad**, then select the suite name to open the results.

The header shows Riley, the mode, run date, and overall result (`Passed` or a count such as `1/1 failed`). The list on the left shows one result for each simulation and iteration. Select a result to review it:

The **Success criteria** panel appears next to the **Transcript**. Review whether `appointment_details_reported` agrees with what Riley actually said. The transcript lists the conversation turn by turn between the AI tester and Riley. For voice runs, also listen to the recording when available; the criterion doesn't grade pronunciation, pauses, or interruptions.

![Passed simulation run with Success criteria beside the Transcript](/_fern-files/_img/8e8a92e7443559b68915206ad9b9dcbdc5f832921edfe5d3f5f1f7fe2decb4be.webp)

Select **Rerun** to run the suite again.

#### cURL

The API flow finds an existing AI tester, then creates a scenario, simulation, simulation suite, and run. A simulation pairs one scenario with one personality, and a suite contains one or more simulations. The **Dashboard** flow provides a guided interface over the same operations.

Create Riley from the **Appointment Scheduler** template in the Dashboard before using this method. Open **Assistants**, then select **Riley**. Find the assistant ID beneath Riley's name in the page header. Select the copy icon next to the ID and use it in place of `<riley-assistant-id>` in step 5.

Set `VAPI_API_KEY` to your private API key. As you complete the requests, replace each placeholder with the corresponding resource ID:

| Placeholder            | Source                                       |
| ---------------------- | -------------------------------------------- |
| `<riley-assistant-id>` | Riley's page header in the Dashboard         |
| `<personality-id>`     | The `id` of the AI tester selected in step 1 |
| `<scenario-id>`        | The `id` returned in step 2                  |
| `<simulation-id>`      | The `id` returned in step 3                  |
| `<suite-id>`           | The `id` returned in step 4                  |
| `<run-id>`             | The `id` returned in step 5                  |

### 1. Find an AI tester

List the available AI tester personalities. Choose a default AI tester and record its `id`. You will pass this value as `personalityId` in step 3.

```bash
curl -sS -X GET "https://api.vapi.ai/eval/simulation/personality" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  | jq .
```

### 2. Create a scenario

This request creates the appointment-booking scenario and its success criteria. The `instructions` field sets the AI tester's intent. The Boolean [**structured output**](/assistants/structured-outputs-quickstart) checks the details Riley reports, not an external calendar. If you change the requested date, update the criterion too.

```bash
curl -X POST "https://api.vapi.ai/eval/simulation/scenario" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Book an appointment",
    "instructions": "You are Alex Taylor, calling to book an appointment for January 20, 2027 at 2pm in America/Los_Angeles. Your test email is alex@example.com. Provide these details when asked. Do not invent other account information. End the call once you receive a confirmation number.",
    "evaluations": [
      {
        "structuredOutput": {
          "name": "appointment_details_reported",
          "description": "Return true only if Riley tells the caller the appointment is confirmed for January 20, 2027 at 2pm Pacific time and provides a confirmation number. Otherwise return false. This checks the reported details, not calendar state.",
          "schema": {
            "type": "boolean"
          }
        },
        "comparator": "=",
        "value": true,
        "required": true
      }
    ]
  }'
```

`comparator` accepts `=`, `!=`, `>`, `<`, `>=`, `<=`. Boolean and string outputs support only `=` and `!=`; the ordering comparators (`>`, `<`, `>=`, `<=`) apply to number and integer outputs. To reuse an existing structured output, pass `structuredOutputId` instead of an inline `structuredOutput`.

The response returns the created scenario, including its `id`. Save the `id` to pass it as `scenarioId` in step 3.

### 3. Create a simulation

This request creates a simulation by pairing a scenario with a personality. The scenario defines what the AI tester does, and the personality defines how the AI tester behaves. You run the resulting simulation against an assistant or squad.

```bash
curl -X POST "https://api.vapi.ai/eval/simulation" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{ "scenarioId": "<scenario-id>", "personalityId": "<personality-id>" }'
```

The response returns the created simulation, including its `id`. Save the `id` to pass it as `simulationId` in step 4.

### 4. Create a simulation suite

This request creates a reusable suite containing the simulation. Add more simulation IDs to `simulationIds` when the suite should test additional scenarios.

```bash
curl -X POST "https://api.vapi.ai/eval/simulation/suite" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Appointment booking tests",
    "simulationIds": ["<simulation-id>"]
  }'
```

The response returns the created suite, including its `id`. Save the `id` to pass it as `simulationSuiteId` in step 5.

### 5. Run the simulation suite

This request starts a suite run against your [**assistant**](/assistants/quickstart) or [**squad**](/squads). Pass the suite, the assistant or squad to test, the transport provider (`vapi.websocket` for voice or `vapi.webchat` for chat), and the number of iterations.

Send an `Idempotency-Key` header with a unique value for this run. Reuse the key and the same body when retrying, so a lost response cannot start and bill a second run. This applies to the first run and every rerun. See [**Run request idempotency**](/observability/simulations-manage#rerun-a-suite) for replay and error behavior.

```bash
curl -X POST "https://api.vapi.ai/eval/simulation/run" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: <unique-key>" \
  -d '{
    "simulations": [{ "type": "simulationSuite", "simulationSuiteId": "<suite-id>" }],
    "target": { "type": "assistant", "assistantId": "<riley-assistant-id>" },
    "transport": { "provider": "vapi.webchat" },
    "iterations": 1
  }'
```

Use `"provider": "vapi.websocket"` for voice.

The response returns the run, including its `id`. Save the `id` to check the result in step 6.

### 6. Check the result

This request fetches the run's current state. Poll it until `status` is `ended`, then read `itemCounts` to see how many simulations passed or failed.

```bash
curl -X GET "https://api.vapi.ai/eval/simulation/run/<run-id>" \
  -H "Authorization: Bearer $VAPI_API_KEY"
```

The response includes `status` (`queued`, `running`, `ended`) and `itemCounts` (`total`, `passed`, `failed`, `running`, `queued`, `canceled`).

## Next steps

Use one iteration to check the setup, then [repeat critical journeys](/test/run-and-maintain-tests#repeat-critical-tests) before release. For a tool-backed booking test, add separate criteria for the requested tool arguments and for reporting its result accurately. Include a tool-error case where Riley must not claim success. A mocked success proves behavior under the supplied result, not an actual booking; verify calendar state separately with sandbox records. See [writing observable success criteria](/test/simulations-best-practices).

#### [Simulations advanced](/observability/simulations-advanced)

Configure variables, tool mocks, webhooks, and structured outputs.

#### [Configure an AI tester](/observability/simulations-configure-ai-tester)

Define the AI tester's scenario, behavior, model, transcriber, and voice.

#### [Simulations overview](/observability/simulations-overview)

What Simulations are and when to use them over Evals.

#### [Structured outputs quickstart](/assistants/structured-outputs-quickstart)

Define the structured outputs your evaluations check against.

#### [Manage simulations](/observability/simulations-manage)

Edit suites, review and rerun results, and maintain test coverage.