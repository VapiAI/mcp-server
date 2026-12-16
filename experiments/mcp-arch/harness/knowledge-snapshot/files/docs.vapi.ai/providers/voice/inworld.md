> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# Inworld

> Configure Inworld text-to-speech models, voices, languages, and synthesis options for a Vapi assistant.

Inworld provides streaming text-to-speech voices that you can use as a Vapi assistant's voice.

You can use Inworld through Vapi's default integration, or use your own Inworld account by connecting it in [Integrations](/providers/integrations).

## Text-to-speech

Set `voice.provider` to `inworld`, `voice.model` to a supported model, and `voice.voiceId` to a voice. Inworld offers many voices; browse and copy a voice's ID from the [Voice Library](/providers/voice/overview).

```bash
curl -X PATCH "https://api.vapi.ai/assistant/ASSISTANT_ID" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "voice": {
      "provider": "inworld",
      "model": "inworld-tts-1.5-mini",
      "voiceId": "Alex",
      "languageCode": "en"
    }
  }'
```

For additional API configuration options, review the [`InworldVoice` fields](/api-reference/assistants/create#request.body.voice.InworldVoice) in the Create Assistant API reference.

### Supported models

The following non-deprecated Inworld model IDs are supported by Vapi. See [Inworld's model catalog](https://docs.inworld.ai/models) for provider details.

| Model                 | Model ID               |
| --------------------- | ---------------------- |
| Realtime TTS 1.5 Max  | `inworld-tts-1.5-max`  |
| Realtime TTS 1.5 Mini | `inworld-tts-1.5-mini` |
| Realtime TTS-2        | `inworld-tts-2`        |

### Configuration options

| Option         | Accepted values         | Description                                          |
| -------------- | ----------------------- | ---------------------------------------------------- |
| `voiceId`      | Inworld voice ID        | Selects an Inworld voice.                            |
| `model`        | Supported model ID      | Selects the text-to-speech model.                    |
| `languageCode` | Supported language code | Selects the synthesis language. The default is `en`. |
| `temperature`  | `0.1` to `2`            | Controls output variance. The default is `1.1`.      |
| `speakingRate` | `0.5` to `1.5`          | Controls speaking speed. The default is `1`.         |

### Supported languages

Set `voice.languageCode` to one of the language codes below. Although Inworld offers additional language coverage for Realtime TTS-2, this table lists the languages currently accepted by Vapi.

| Language   | Language code | Realtime TTS 1.5 Max | Realtime TTS 1.5 Mini | Realtime TTS-2 |
| ---------- | ------------- | -------------------- | --------------------- | -------------- |
| Arabic     | `ar`          | X                    | X                     | X              |
| Chinese    | `zh`          | X                    | X                     | X              |
| Dutch      | `nl`          | X                    | X                     | X              |
| English    | `en`          | X                    | X                     | X              |
| French     | `fr`          | X                    | X                     | X              |
| German     | `de`          | X                    | X                     | X              |
| Hebrew     | `he`          | X                    | X                     | X              |
| Hindi      | `hi`          | X                    | X                     | X              |
| Italian    | `it`          | X                    | X                     | X              |
| Japanese   | `ja`          | X                    | X                     | X              |
| Korean     | `ko`          | X                    | X                     | X              |
| Polish     | `pl`          | X                    | X                     | X              |
| Portuguese | `pt`          | X                    | X                     | X              |
| Russian    | `ru`          | X                    | X                     | X              |
| Spanish    | `es`          | X                    | X                     | X              |

## Related

#### [Voices](/providers/voice/overview)

Compare every text-to-speech provider Vapi supports.