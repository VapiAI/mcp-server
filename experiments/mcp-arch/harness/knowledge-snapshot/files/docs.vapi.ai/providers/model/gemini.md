> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# Google

> Configure Google Gemini as your Vapi assistant's language model and choose from the models Vapi supports.

Google provides language models for Vapi voice agents.

You can use Google through Vapi's default integration, or connect your own account in [Integrations](/providers/integrations).

## Supported capability

| Capability     | Provider value |
| -------------- | -------------- |
| Language model | `google`       |

## Language model

Set `model.provider` to `google` and `model.model` to a Gemini model.

```bash
curl -X PATCH "https://api.vapi.ai/assistant/ASSISTANT_ID" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": { "provider": "google", "model": "gemini-2.5-flash" }
  }'
```

For additional API configuration options, review the [`GoogleModel` fields](/api-reference/assistants/create#request.body.model.Google) in the Create Assistant API reference.

| Model                 | Model ID                 |
| --------------------- | ------------------------ |
| Gemini 3.8 Flash      | `gemini-3.8-flash`       |
| Gemini 3.5 Flash      | `gemini-3.5-flash`       |
| Gemini 3.1 Flash Lite | `gemini-3.1-flash-lite`  |
| Gemini 3 Flash        | `gemini-3-flash-preview` |
| Gemini 2.5 Pro        | `gemini-2.5-pro`         |
| Gemini 2.5 Flash      | `gemini-2.5-flash`       |
| Gemini 2.5 Flash Lite | `gemini-2.5-flash-lite`  |

## Related

#### [Google speech-to-text](/providers/transcriber/google)

Configure Google for speech-to-text.

#### [Model providers](/providers/model/overview)

Compare every language model provider Vapi supports.