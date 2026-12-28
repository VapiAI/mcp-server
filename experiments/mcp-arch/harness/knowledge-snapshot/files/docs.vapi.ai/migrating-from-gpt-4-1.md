> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# Migrating from GPT-4.1

> OpenAI is retiring GPT-4.1 on January 14, 2027. See which model Vapi recommends moving your assistant to, with prompt tips and a migration guide that tests the change on copies first.

> **Note**
>
> The figures on this page come from benchmarks the Vapi team ran in November 2026. Our recommendation will change as new models become available.

## GPT-4.1 deprecation

OpenAI is retiring several models on January 14, 2027. The affected models are:

* `gpt-4.1`, including `gpt-4.1-2025-04-14`
* `gpt-4.1-mini`, including `gpt-4.1-mini-2025-04-14`
* `gpt-4o`, including `gpt-4o-2024-08-06` and `gpt-4o-2024-11-20`
* `gpt-4o-mini`, including `gpt-4o-mini-2024-07-18`

## What to do

> **Note**
>
> Sapien is in beta, so its behavior and recommended settings may change.

If latency and intelligence matter for your assistant, consider Sapien, a model that Vapi builds and hosts.

Sapien's median time to first token is \~250 ms, around 50% faster than GPT-4.1 (\~535 ms). On our voice-agent test suite it also scored higher than GPT-4.1 on intelligence, and it costs less.

![Median time to first token: Sapien about 250 ms, GPT-4.1 about 535 ms. Lower is faster.](/_fern-files/vapi.docs.buildwithfern.com/8c3ccf86a30157dcbfeb9736c9d6a3149c1e8704cfc11a385f20802280adb9ca/static/images/model-migration/sapien-ttft-light.svg)![Median time to first token: Sapien about 250 ms, GPT-4.1 about 535 ms. Lower is faster.](/_fern-files/vapi.docs.buildwithfern.com/9ebb70964bfd222f92587afd228212558ab33b3981eb6b447811acb84ce8ae60/static/images/model-migration/sapien-ttft-dark.svg)

To use Sapien, set these fields in your assistant's `model` object:

```json
{
  "model": {
    "provider": "vapi",
    "model": "sapien"
  }
}
```

## How to migrate to Sapien

Use the [migration guide](/migrating-from-gpt-4-1/migration-guide) to move your assistant to Sapien. Paste the [migration starter prompt](/migrating-from-gpt-4-1/migration-guide#migration-starter-prompt) into your coding agent, such as Claude Code or Codex. The agent then uses Vapi's migration skills to:

* Build a test suite from your real calls.
* Make a copy of your assistant on Sapien, with the prompt tips applied.
* Compare the copy with your live assistant.

Your live assistant doesn't change until you switch it yourself.

#### [Migration guide](/migrating-from-gpt-4-1/migration-guide)

Move your assistant to Sapien with your coding agent and test it on a copy before you switch.

## Prompt tips for Sapien

#### [Prompt tips for Sapien](/migrating-from-gpt-4-1/gpt-4-1-to-sapien)

Recommended settings and the prompt changes that help when moving assistants from GPT-4.1 to Sapien.

## Other models

If Sapien doesn't fit your assistant, use the prompt tips for [5.6 Terra and 6.1 Terra](/migrating-from-gpt-4-1/gpt-4-1-to-gpt-5-6-and-gpt-6-1-terra) or [5.6 Luna and 6 Luna](/migrating-from-gpt-4-1/gpt-4-1-to-gpt-5-6-and-gpt-6-luna). The migration guide works the same way for each model.

## FAQs

#### Will the migration change my live assistant?

No. You test the new model on copies of your assistant, and you make the live model change yourself when you're ready. For more information, see the [migration guide](/migrating-from-gpt-4-1/migration-guide).

#### Which model should I start with?

Start with Sapien, our recommended model. It responds with low latency and keeps the reasoning most assistants need, at a lower cost than GPT-4.1.

#### What do the migration simulations not test?

The simulations test only the model's behavior, not interruptions, endpointing, latency, or voice. Check 5 to 20 core scenarios in voice before you roll out.

#### Does the migration guide only work for GPT-4.1?

The process works for any model change. Prompt tips currently exist only for moving from GPT-4.1 to Sapien, Terra, and Luna.

#### Can I migrate a transient assistant or one with zero data retention?

Yes. For these assistants, the `migration-flow-map` skill reads only the prompt and configuration instead of production calls.

#### Are the model card's prompt changes enough on their own?

Not always. The model cards cover the main changes found in testing, and your assistant may still need a few rounds of testing and prompt changes.