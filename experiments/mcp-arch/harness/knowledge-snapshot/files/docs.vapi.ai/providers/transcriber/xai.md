> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# xAI

> Configure xAI as your Vapi assistant's transcriber, including supported models, languages, and transcription options.

xAI provides speech-to-text for Vapi voice agents.

You can use xAI through Vapi's default integration, or connect your own account in [Integrations](/providers/integrations).

## Supported capability

| Capability     | Provider value |
| -------------- | -------------- |
| Speech-to-text | `xai`          |

## Speech-to-text

Set `transcriber.provider` to `xai`. The optional `model` field currently accepts only `default`. Set `language` when you want deterministic language-specific formatting.

```bash
curl -X PATCH "https://api.vapi.ai/assistant/ASSISTANT_ID" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "transcriber": {
      "provider": "xai",
      "model": "default",
      "language": "en"
    }
  }'
```

For additional API configuration options, review the [`XaiTranscriber` fields](/api-reference/assistants/create#request.body.transcriber.XaiTranscriber) in the Create Assistant API reference.

### Transcriber options

| Field      | Required | Vapi behavior                | Description                                                                    |
| ---------- | -------- | ---------------------------- | ------------------------------------------------------------------------------ |
| `model`    | No       | Uses xAI's current STT model | The only accepted value is `default`.                                          |
| `language` | No       | Defaults to English          | An accepted language code used for deterministic transcription and formatting. |

### Supported languages

| Language   | Language code |
| ---------- | ------------- |
| Arabic     | `ar`          |
| Czech      | `cs`          |
| Danish     | `da`          |
| Dutch      | `nl`          |
| English    | `en`          |
| Filipino   | `fil`         |
| French     | `fr`          |
| German     | `de`          |
| Hindi      | `hi`          |
| Indonesian | `id`          |
| Italian    | `it`          |
| Japanese   | `ja`          |
| Korean     | `ko`          |
| Macedonian | `mk`          |
| Malay      | `ms`          |
| Persian    | `fa`          |
| Polish     | `pl`          |
| Portuguese | `pt`          |
| Romanian   | `ro`          |
| Russian    | `ru`          |
| Spanish    | `es`          |
| Swedish    | `sv`          |
| Thai       | `th`          |
| Turkish    | `tr`          |
| Vietnamese | `vi`          |

## Related

#### [xAI language models](/providers/model/xai)

Configure xAI for language models.

#### [xAI text-to-speech](/providers/voice/xai)

Configure xAI for text-to-speech.

#### [Transcriber providers](/providers/transcriber/overview)

Compare every transcriber provider Vapi supports.