> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# Cartesia

> Configure Cartesia as your Vapi assistant's text-to-speech provider, including supported languages and voice options.

Cartesia provides text-to-speech for Vapi voice agents.

You can use Cartesia through Vapi's default integration, or connect your own account in [Integrations](/providers/integrations).

## Supported capability

| Capability     | Provider value |
| -------------- | -------------- |
| Text-to-speech | `cartesia`     |

## Text-to-speech

Set `voice.provider` to `cartesia` and `voice.voiceId` to a voice. `voice.model` is optional because Vapi selects the appropriate model for the voice ID when you omit it. To select a model explicitly, use one of the supported model IDs below.

Cartesia offers many voices and supports voice cloning. You can browse and copy a voice's ID from the [Voice Library](/providers/voice/overview).

```bash
curl -X PATCH "https://api.vapi.ai/assistant/ASSISTANT_ID" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "voice": {
      "provider": "cartesia",
      "model": "sonic-3.5",
      "voiceId": "VOICE_ID"
    }
  }'
```

For additional API configuration options, review the [`CartesiaVoice` fields](/api-reference/assistants/create#request.body.voice.CartesiaVoice) in the Create Assistant API reference.

### Supported models

| Model                                | Model ID               |
| ------------------------------------ | ---------------------- |
| Sonic 3.6                            | `sonic-3.6`            |
| Sonic 3.6 (August 27, 2026 snapshot) | `sonic-3.6-2026-08-27` |
| Sonic 3.5                            | `sonic-3.5`            |
| Sonic 3.5 (May 4, 2026 snapshot)     | `sonic-3.5-2026-05-04` |
| Sonic 3                              | `sonic-3`              |
| Sonic 3 (January 12, 2026 snapshot)  | `sonic-3-2026-01-12`   |
| Sonic Preview                        | `sonic-preview`        |

### Supported languages

Language support depends on the selected model. The following model and language combinations are currently supported by Vapi. Dated snapshot models (for example, `sonic-3-2026-01-12`) match their base model's language coverage.

On Sonic 3, Sonic 3.5, and Sonic 3.6 models, including their snapshots, any voice can speak any language the model supports. Set `voice.language` to choose it.

| Language   | Language code | Sonic 3.6 | Sonic 3.5 / Sonic 3 | Sonic Preview |
| ---------- | ------------- | --------- | ------------------- | ------------- |
| Arabic     | `ar`          | X         | X                   |               |
| Bangla     | `bn`          | X         | X                   |               |
| Bulgarian  | `bg`          | X         | X                   |               |
| Chinese    | `zh`          | X         | X                   |               |
| Croatian   | `hr`          | X         | X                   |               |
| Czech      | `cs`          | X         | X                   |               |
| Danish     | `da`          | X         | X                   |               |
| Dutch      | `nl`          | X         | X                   |               |
| English    | `en`          | X         | X                   | X             |
| Filipino   | `tl`          | X         | X                   |               |
| Finnish    | `fi`          | X         | X                   |               |
| French     | `fr`          | X         | X                   |               |
| Georgian   | `ka`          | X         | X                   |               |
| German     | `de`          | X         | X                   |               |
| Greek      | `el`          | X         | X                   |               |
| Gujarati   | `gu`          | X         | X                   |               |
| Hebrew     | `he`          | X         | X                   |               |
| Hindi      | `hi`          | X         | X                   |               |
| Hungarian  | `hu`          | X         | X                   |               |
| Indonesian | `id`          | X         | X                   |               |
| Italian    | `it`          | X         | X                   |               |
| Japanese   | `ja`          | X         | X                   |               |
| Kannada    | `kn`          | X         | X                   |               |
| Korean     | `ko`          | X         | X                   |               |
| Malay      | `ms`          | X         | X                   |               |
| Malayalam  | `ml`          | X         | X                   |               |
| Marathi    | `mr`          | X         | X                   |               |
| Norwegian  | `no`          | X         | X                   |               |
| Odia       | `or`          | X         |                     |               |
| Polish     | `pl`          | X         | X                   |               |
| Portuguese | `pt`          | X         | X                   |               |
| Punjabi    | `pa`          | X         | X                   |               |
| Romanian   | `ro`          | X         | X                   |               |
| Russian    | `ru`          | X         | X                   |               |
| Slovak     | `sk`          | X         | X                   |               |
| Spanish    | `es`          | X         | X                   |               |
| Swedish    | `sv`          | X         | X                   |               |
| Tamil      | `ta`          | X         | X                   |               |
| Telugu     | `te`          | X         | X                   |               |
| Thai       | `th`          | X         | X                   |               |
| Turkish    | `tr`          | X         | X                   |               |
| Ukrainian  | `uk`          | X         | X                   |               |
| Urdu       | `ur`          | X         |                     |               |
| Vietnamese | `vi`          | X         | X                   |               |

### Regional locales

On `sonic-3.6` and `sonic-3.6-2026-08-27`, you can set `voice.language` through the API to a regional locale, such as `es-MX` or `en-GB`, instead of a base language code. Vapi accepts 56 locales. See the [`CartesiaVoice` fields](/api-reference/assistants/create#request.body.voice.CartesiaVoice) for the full list.

Locale codes are case-insensitive and accept an underscore, so `es_mx` and `ES-MX` both work. Vapi stores them in the standard form, such as `es-MX`. If you set a locale without setting `voice.model`, Vapi uses `sonic-3.6`. Vapi rejects locale codes on other models.

```bash
curl -X PATCH "https://api.vapi.ai/assistant/ASSISTANT_ID" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "voice": {
      "provider": "cartesia",
      "model": "sonic-3.6",
      "voiceId": "VOICE_ID",
      "language": "es-MX"
    }
  }'
```

## Related

#### [Cartesia speech-to-text](/providers/transcriber/cartesia)

Configure Cartesia for speech-to-text.

#### [Voice providers](/providers/voice/overview)

Compare every voice provider Vapi supports.