> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# LMNT

> Configure an LMNT voice for a Vapi assistant and find its voice ID in the Vapi Voice Library.

LMNT provides streaming text-to-speech voices for Vapi assistants, including voices from its catalog and supported cloned voices.

You can use LMNT through Vapi's default integration, or use your own LMNT account by connecting it in [Integrations](/providers/integrations).

## Text-to-speech

Set `voice.provider` to `lmnt` and `voice.voiceId` to a voice. LMNT offers many voices and supports voice cloning. You can browse and copy a voice's ID from the [Voice Library](/providers/voice/overview); the default voice is `morgan`.

```bash
curl -X PATCH "https://api.vapi.ai/assistant/ASSISTANT_ID" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "voice": {
      "provider": "lmnt",
      "voiceId": "morgan",
      "language": "auto"
    }
  }'
```

For additional API configuration options, review the [`LMNTVoice` fields](/api-reference/assistants/create#request.body.voice.LMNTVoice) in the Create Assistant API reference.

### Configuration options

| Option     | Accepted values                   | Description                                        |
| ---------- | --------------------------------- | -------------------------------------------------- |
| `voiceId`  | LMNT voice ID                     | Selects a preset, shared, or cloned LMNT voice.    |
| `language` | Supported language code or `auto` | Selects a language or enables automatic detection. |
| `speed`    | `0.25` to `2`                     | Controls speaking speed.                           |

### Supported languages

Set `voice.language` to `auto` to automatically detect the language, or use one of the supported language codes below.

The following languages are included in [LMNT's supported language catalog](https://docs.lmnt.com/build-with-lmnt/languages) and accepted by Vapi.

| Language   | Language code |
| ---------- | ------------- |
| Arabic     | `ar`          |
| Assamese   | `as`          |
| Bengali    | `bn`          |
| Chinese    | `zh`          |
| Czech      | `cs`          |
| Danish     | `da`          |
| Dutch      | `nl`          |
| English    | `en`          |
| Finnish    | `fi`          |
| French     | `fr`          |
| German     | `de`          |
| Hindi      | `hi`          |
| Indonesian | `id`          |
| Italian    | `it`          |
| Japanese   | `ja`          |
| Korean     | `ko`          |
| Malayalam  | `ml`          |
| Marathi    | `mr`          |
| Polish     | `pl`          |
| Portuguese | `pt`          |
| Russian    | `ru`          |
| Slovak     | `sk`          |
| Spanish    | `es`          |
| Swedish    | `sv`          |
| Tamil      | `ta`          |
| Telugu     | `te`          |
| Thai       | `th`          |
| Turkish    | `tr`          |
| Ukrainian  | `uk`          |
| Urdu       | `ur`          |
| Vietnamese | `vi`          |

## Related

#### [Voices](/providers/voice/overview)

Compare every text-to-speech provider Vapi supports.