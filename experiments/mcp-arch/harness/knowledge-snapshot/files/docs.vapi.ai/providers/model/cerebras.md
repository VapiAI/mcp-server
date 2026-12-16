> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# Cerebras

> Connect a Cerebras API key to Vapi and configure an assistant with an exact model ID from your Cerebras account.

Cerebras is a large language model provider that runs open models with very fast inference. Connect your own Cerebras account to use its models on a Vapi assistant.

## What is Cerebras

Cerebras serves open large language models on its own inference hardware, optimized for low latency.

## Connect Cerebras

Cerebras requires your own account. Connect your Cerebras API key on the [Integrations](/providers/integrations) page before configuring an assistant.

## Language model

Set `model.provider` to `cerebras`. Set `model.model` to the exact model ID of a Cerebras model that your connected account can access.

```bash
curl -X PATCH "https://api.vapi.ai/assistant/ASSISTANT_ID" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": {
      "provider": "cerebras",
      "model": "YOUR_CEREBRAS_MODEL_ID"
    }
  }'
```

For additional API configuration options, review the [`CerebrasModel` fields](/api-reference/assistants/create#request.body.model.Cerebras) in the Create Assistant API reference.

## Related

#### [Integrations](/providers/integrations)

Connect your Cerebras API key.

#### [Language models](/providers/model/overview)

Compare every language model provider Vapi supports.