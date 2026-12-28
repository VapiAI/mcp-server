> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# DeepSeek

> Connect a DeepSeek API key to Vapi and configure an assistant with a supported DeepSeek model.

DeepSeek is a large language model provider focused on chat and reasoning models. Connect your own DeepSeek account to use its models on a Vapi assistant.

## What is DeepSeek

DeepSeek builds large language models for chat and reasoning use cases.

## Connect DeepSeek

DeepSeek requires your own account. Connect your DeepSeek API key on the [Integrations](/providers/integrations) page before configuring an assistant. Without a connected DeepSeek key, the models below will not work.

## Language model

Set `model.provider` to `deep-seek` and `model.model` to a supported model.

```bash
curl -X PATCH "https://api.vapi.ai/assistant/ASSISTANT_ID" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": { "provider": "deep-seek", "model": "deepseek-chat" }
  }'
```

For additional API configuration options, review the [`DeepSeekModel` fields](/api-reference/assistants/create#request.body.model.DeepSeek) in the Create Assistant API reference.

| Model          | Model ID            |
| -------------- | ------------------- |
| DeepSeek Flash | `deepseek-flash`    |
| DeepSeek-V3    | `deepseek-chat`     |
| DeepSeek-R1    | `deepseek-reasoner` |

## Related

#### [Integrations](/providers/integrations)

Connect your DeepSeek API key.

#### [Language models](/providers/model/overview)

Compare every language model provider Vapi supports.