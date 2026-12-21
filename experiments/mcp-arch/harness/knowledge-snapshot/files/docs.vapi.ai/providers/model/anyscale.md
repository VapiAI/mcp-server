> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# Anyscale

> Connect an Anyscale account to Vapi and configure an assistant with the exact model ID available through your Anyscale account.

## What is Anyscale

Anyscale provides OpenAI-compatible endpoints for serving language models. Use the Anyscale integration when you want your Vapi assistant to use a model available through your Anyscale account.

## Connect Anyscale

Before using Anyscale, connect your account on the [Integrations](https://dashboard.vapi.ai/settings/integrations) page.

## Language model

Set `model.provider` to `anyscale`. Set `model.model` to the exact model ID available through your connected Anyscale account.

```bash
curl -X PATCH "https://api.vapi.ai/assistant/ASSISTANT_ID" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": {
      "provider": "anyscale",
      "model": "YOUR_ANYSCALE_MODEL_ID"
    }
  }'
```

For additional configuration options, review the [`AnyscaleModel` fields](/api-reference/assistants/create#request.body.model.Anyscale) in the Create Assistant API reference.

## Related

#### [Anyscale model serving](https://docs.anyscale.com/llm/serving)

Learn how Anyscale serves language models through OpenAI-compatible endpoints.

#### [Language models](/providers/model/overview)

Compare every language model provider Vapi supports.