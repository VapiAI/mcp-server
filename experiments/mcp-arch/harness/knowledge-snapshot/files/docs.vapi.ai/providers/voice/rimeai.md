> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# Rime AI

> Configure a Rime AI model and voice for a Vapi assistant and find its voice ID in the Vapi Voice Library.

Rime AI provides streaming text-to-speech models and voices that you can use as a Vapi assistant's voice.

You can use Rime AI through Vapi's default integration, or use your own Rime AI account by connecting it in [Integrations](/providers/integrations).

## Text-to-speech

Set `voice.provider` to `rime-ai`, `voice.model` to a Rime model, and `voice.voiceId` to a voice. Rime AI offers many voices and supports voice cloning; browse and copy a voice's ID from the [Voice Library](/providers/voice/overview).

```bash
curl -X PATCH "https://api.vapi.ai/assistant/ASSISTANT_ID" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "voice": {
      "provider": "rime-ai",
      "model": "arcana",
      "voiceId": "luna",
      "language": "en"
    }
  }'
```

For additional API configuration options, review the [`RimeAIVoice` fields](/api-reference/assistants/create#request.body.voice.RimeAIVoice) in the Create Assistant API reference.

### Supported models

| Model   | Model ID |
| ------- | -------- |
| Coda    | `coda`   |
| Arcana  | `arcana` |
| Mist v2 | `mistv2` |
| Mist    | `mist`   |

### Supported languages

Language support depends on the selected model. The following model and language combinations are currently supported by Vapi.

| Language   | Language code | Arcana | Mist v2 | Mist |
| ---------- | ------------- | ------ | ------- | ---- |
| Arabic     | `ar`          | X      |         |      |
| English    | `en`          | X      | X       | X    |
| French     | `fr`          | X      | X       | X    |
| German     | `de`          | X      | X       | X    |
| Hebrew     | `he`          | X      |         |      |
| Hindi      | `hi`          | X      |         |      |
| Japanese   | `ja`          | X      |         |      |
| Portuguese | `pt`          | X      |         |      |
| Sinhala    | `si`          | X      |         |      |
| Spanish    | `es`          | X      | X       | X    |
| Tamil      | `ta`          | X      |         |      |

## Related

#### [Voices](/providers/voice/overview)

Compare every text-to-speech provider Vapi supports.