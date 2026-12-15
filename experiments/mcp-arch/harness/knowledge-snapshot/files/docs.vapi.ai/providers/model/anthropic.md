> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# Anthropic

> Connect Anthropic to Vapi to use Claude models as your voice agent's language model. Covers the supported Claude models and how to use them in the API.

Anthropic is a large language model provider whose Claude models generate your voice agent's responses. Connect Anthropic to use Claude on a Vapi assistant. This page covers what Anthropic is and the models it supports.

## What is Anthropic

Anthropic builds the Claude family of large language models. On Vapi, you select a Claude model as the LLM for a voice agent.

You can use Anthropic through Vapi's default integration, or use your own Anthropic account by connecting it in [Integrations](/providers/integrations). To run the same Claude models through AWS instead, see [Anthropic Bedrock](/providers/model/anthropic-bedrock).

## Language model

Set `model.provider` to `anthropic` and `model.model` to a Claude model.

```bash
curl -X PATCH "https://api.vapi.ai/assistant/ASSISTANT_ID" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": { "provider": "anthropic", "model": "claude-opus-4-6" }
  }'
```

For additional API configuration options, review the [`AnthropicModel` fields](/api-reference/assistants/create#request.body.model.Anthropic) in the Create Assistant API reference.

| Model             | Model ID                     |
| ----------------- | ---------------------------- |
| Claude Opus 4.6   | `claude-opus-4-6`            |
| Claude Opus 4.5   | `claude-opus-4-5-20251101`   |
| Claude Sonnet 5   | `claude-sonnet-5`            |
| Claude Sonnet 4.6 | `claude-sonnet-4-6`          |
| Claude Sonnet 4.5 | `claude-sonnet-4-5-20250929` |
| Claude Haiku 5.5  | `claude-haiku-5-5`           |
| Claude Haiku 4.5  | `claude-haiku-4-5-20251001`  |

## Related

#### [Anthropic Bedrock](/providers/model/anthropic-bedrock)

Run the same Claude models through AWS Bedrock.

#### [Model providers](/providers/model/overview)

Compare every LLM provider Vapi supports.