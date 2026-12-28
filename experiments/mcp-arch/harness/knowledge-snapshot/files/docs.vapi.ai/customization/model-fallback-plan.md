> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# Model fallback configuration

> Configure fallbackModels for OpenAI and Anthropic Bedrock models in the Dashboard or API, and compare model fallback with voice and transcriber fallback.

Model fallback lets a backup language model take over automatically if your primary model fails, so the call can keep going. You can configure fallback models for the [OpenAI](/providers/model/openai) and [Anthropic Bedrock](/providers/model/anthropic-bedrock) providers. Vapi models fall back automatically, so you don't configure fallback models for them.

## How it works

When a model failure occurs, Vapi will:

1. Detect the failure of the primary model.
2. If `fallbackModels` is configured, choose a fallback model.

Fallback models stay on the same provider as your primary model. To protect against a provider-wide outage, pair model fallback with [voice fallback](/voice-fallback-plan) and [transcriber fallback](/customization/transcriber-fallback-plan) on the other two pipeline components, which do support cross-provider fallback.

## Configure via Dashboard

You can configure a fallback model for Anthropic Bedrock in the Dashboard. To configure OpenAI fallback models, use the [API](#configure-via-api).

#### Open the assistant

Open the [Dashboard](https://dashboard.vapi.ai/). Select **Assistants**, then select an assistant.

#### Open the model settings

Select the **Model** card, then choose an Anthropic Bedrock model.

#### Add a fallback model

Expand **Advanced**. Under **Fallback model**, select **Add fallback model**, then choose a model.

## Configure via API

Add the `fallbackModels` field directly to your assistant's `model` object, next to `model.model`. Models don't use a `fallbackPlan` wrapper like `voice.fallbackPlan.voices` and `transcriber.fallbackPlan.transcribers`.

### OpenAI

Set `model.fallbackModels` to an array of OpenAI model IDs. If the primary model fails, these models are tried, starting with the one expected to respond fastest. Configured fallback models might not be enabled for every account. See [`fallbackModels` for OpenAI](/api-reference/assistants/create#request.body.model.OpenAI.fallbackModels) in the API reference.

```json
{
  "model": {
    "provider": "openai",
    "model": "gpt-5.5",
    "fallbackModels": ["gpt-5.4", "gpt-4.1"]
  }
}
```

> **Note**
>
> Most assistants don't need `fallbackModels`. The fastest fallback models that suit your primary model are found automatically.

### Anthropic Bedrock

Set `model.fallbackModels` to an array with one Claude model ID available through Bedrock. Bedrock accepts at most one fallback model. See [`fallbackModels` for Anthropic Bedrock](/api-reference/assistants/create#request.body.model.AnthropicBedrock.fallbackModels) in the API reference.

```json
{
  "model": {
    "provider": "anthropic-bedrock",
    "model": "claude-sonnet-4-6",
    "fallbackModels": ["claude-haiku-4-5-20251001"]
  }
}
```

## Verify the configuration

Retrieve the assistant with [Get Assistant](/api-reference/assistants/get) and confirm that `model.fallbackModels` lists your fallback models.

## FAQ

#### Can I fall back from one provider to a different provider, like voice and transcriber fallback do?

Not yet. `fallbackModels` only lets you specify backup models from the same provider as your primary model. Use [voice fallback](/voice-fallback-plan) and [transcriber fallback](/customization/transcriber-fallback-plan) to protect those two pipeline components against a provider-wide outage.

#### Does fallback affect pricing?

Each model is billed at its normal rate. If the primary model uses tokens before it fails, that usage can be included in the call's cost along with the fallback model's usage.

#### Why am I not seeing a fallbackModels option for my provider?

`fallbackModels` is currently only available on `OpenAIModel` and `AnthropicBedrockModel`.

#### Can I use model fallback with GPT-Live?

No. GPT-Live doesn't support model fallbacks, and a GPT-Live model can't be a fallback model. See [GPT-Live configuration](/gpt-live/configuration).

## Related

#### [Voice fallback configuration](/voice-fallback-plan)

Configure fallback voices that activate automatically when your primary voice provider fails.

#### [Transcriber fallback configuration](/customization/transcriber-fallback-plan)

Configure fallback transcribers so calls keep working if your primary speech-to-text provider fails.

#### [Model providers](/providers/model/overview)

Compare every language model provider Vapi supports.