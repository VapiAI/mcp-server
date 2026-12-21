> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# xAI

> Configure xAI as your Vapi assistant's language model and choose from the Grok models Vapi supports.

xAI provides language models for Vapi voice agents.

You can use xAI through Vapi's default integration, or connect your own account in [Integrations](/providers/integrations).

## Supported capability

| Capability     | Provider value |
| -------------- | -------------- |
| Language model | `xai`          |

## Language model

Set `model.provider` to `xai` and `model.model` to one of the models Vapi currently supports:

```bash
curl -X PATCH "https://api.vapi.ai/assistant/ASSISTANT_ID" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": {
      "provider": "xai",
      "model": "grok-4.3"
    }
  }'
```

For additional API configuration options, review the [`XaiModel` fields](/api-reference/assistants/create#request.body.model.XAI) in the Create Assistant API reference.

| Model                   | Model ID                       |
| ----------------------- | ------------------------------ |
| Grok 4.3 Non-Reasoning  | `grok-4.3`                     |
| Grok 4.20 Reasoning     | `grok-4.20-0309-reasoning`     |
| Grok 4.20 Non-Reasoning | `grok-4.20-0309-non-reasoning` |

You can also set the common model options `temperature` (`0` to `2`) and `maxTokens` (`50` to `10000`). If omitted, Vapi uses `0.5` and `250`, respectively.

## Related

#### [xAI text-to-speech](/providers/voice/xai)

Configure xAI for text-to-speech.

#### [xAI speech-to-text](/providers/transcriber/xai)

Configure xAI for speech-to-text.

#### [Model providers](/providers/model/overview)

Compare every language model provider Vapi supports.