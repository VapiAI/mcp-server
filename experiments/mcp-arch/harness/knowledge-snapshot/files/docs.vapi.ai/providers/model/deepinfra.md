> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# DeepInfra

> Connect a DeepInfra account to Vapi and configure an assistant with an exact model ID from DeepInfra's current model catalog.

## What is DeepInfra

DeepInfra provides hosted inference for language models. Use the DeepInfra integration when you want your Vapi assistant to use a model available through your DeepInfra account.

## Connect DeepInfra

Before using DeepInfra, connect your account on the [Integrations](https://dashboard.vapi.ai/settings/integrations) page.

## Language model

Set `model.provider` to `deepinfra`. Set `model.model` to the exact model ID from the [DeepInfra model catalog](https://docs.deepinfra.com/api-reference/models/models-list) that your connected account can access.

```bash
curl -X PATCH "https://api.vapi.ai/assistant/ASSISTANT_ID" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": {
      "provider": "deepinfra",
      "model": "YOUR_DEEPINFRA_MODEL_ID"
    }
  }'
```

For additional configuration options, review the [`DeepInfraModel` fields](/api-reference/assistants/create#request.body.model.DeepInfra) in the Create Assistant API reference.

## Related

#### [DeepInfra models](https://docs.deepinfra.com/api-reference/models/models-list)

Browse the models currently served by DeepInfra.

#### [Language models](/providers/model/overview)

Compare every language model provider Vapi supports.