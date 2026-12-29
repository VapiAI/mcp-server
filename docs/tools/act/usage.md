# act

Ask the user to confirm the target and cost before triggering a call, simulation run, model-backed docs answer or other billable operation. The client must present an approval form for each action. Refusal, expiry or unsupported elicitation stops execution.

```json
{"operation":"simulation-runs.create","body":{"simulations":[{"type":"simulationSuite","simulationSuiteId":"SUITE_ID"}],"target":{"type":"assistant","assistantId":"ASSISTANT_ID"}}}
```

Use learn schema to check the required fields for a run. For a phone call, ask who the call is on behalf of and use a saved assistant with a published version.

```json
{"operation":"calls.create","body":{"assistantId":"ASSISTANT_ID","phoneNumberId":"PHONE_ID","number":"+14155550166","callerName":"Ava"}}
```

Optional `firstMessage` replaces the saved greeting. Optional `scheduledAt` takes an ISO timestamp. The server pins a published assistant version for both immediate and scheduled calls. It prefixes the recording consent message or greeting and any configured voicemail message with “This is an AI assistant calling on behalf of Ava.”

Call preparation stops before approval if it cannot verify the voicemail behavior, including when the assistant uses a custom voicemail tool or references tools whose behavior cannot be verified. Use an assistant version with a standard voicemail message and verifiable tools.

The approval form shows the pinned version and final messages. If those details change before a continuation, request fresh approval. The assistant speaks first with interruptions disabled. Audio openers and arbitrary overrides are rejected. Never repeat a call to retrieve a longer response. Use [result paging](../read/usage.md).
