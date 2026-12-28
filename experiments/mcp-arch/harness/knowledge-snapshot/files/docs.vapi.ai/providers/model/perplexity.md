> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# Perplexity

> Connect a Perplexity account to Vapi and configure an assistant with an exact model ID supported by the Perplexity Sonar API.

## What is Perplexity

Perplexity provides online language models that can generate responses using current web information. Use the Perplexity integration when you want a Sonar model to generate your Vapi assistant's responses.

## Connect Perplexity

Before using Perplexity, connect your account on the [Integrations](https://dashboard.vapi.ai/settings/integrations) page.

## Language model

Set `model.provider` to `perplexity-ai`. Set `model.model` to the exact model ID from the [Perplexity Sonar model catalog](https://docs.perplexity.ai/docs/sonar/models) that your connected account can access.

```bash
curl -X PATCH "https://api.vapi.ai/assistant/ASSISTANT_ID" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": {
      "provider": "perplexity-ai",
      "model": "YOUR_PERPLEXITY_MODEL_ID"
    }
  }'
```

For additional configuration options, review the [`PerplexityAIModel` fields](/api-reference/assistants/create#request.body.model.PerplexityAI) in the Create Assistant API reference.

## Related

#### [Perplexity Sonar models](https://docs.perplexity.ai/docs/sonar/models)

Browse the Sonar model IDs currently accepted by Perplexity.

#### [Language models](/providers/model/overview)

Compare every language model provider Vapi supports.