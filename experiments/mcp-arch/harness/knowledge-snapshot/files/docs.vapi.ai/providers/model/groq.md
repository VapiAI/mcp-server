> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# Groq

> Connect Groq to Vapi, choose a supported model, and configure it as your assistant's language model.

Groq provides low-latency inference for supported open and partner models. In Vapi, Groq acts as the language model that generates your assistant's responses.

You can use Groq through Vapi's default integration, or use your own Groq account by connecting it in [Integrations](/providers/integrations).

## Language model

Set `model.provider` to `groq` and `model.model` to one of the supported models below.

```bash
curl -X PATCH "https://api.vapi.ai/assistant/ASSISTANT_ID" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": { "provider": "groq", "model": "openai/gpt-oss-120b" }
  }'
```

For additional API configuration options, review the [`GroqModel` fields](/api-reference/assistants/create#request.body.model.Groq) in the Create Assistant API reference.

These are the Groq models currently selectable in Vapi.

| Model        | Model ID              |
| ------------ | --------------------- |
| GPT-OSS 20B  | `openai/gpt-oss-20b`  |
| GPT-OSS 120B | `openai/gpt-oss-120b` |

## Related

#### [Groq models](https://console.groq.com/docs/models)

Check current upstream availability and model lifecycle information.

#### [Language models](/providers/model/overview)

Compare every language model provider Vapi supports.