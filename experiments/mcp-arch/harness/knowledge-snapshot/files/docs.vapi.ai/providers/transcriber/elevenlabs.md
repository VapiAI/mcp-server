> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# ElevenLabs

> Configure ElevenLabs as your Vapi assistant's transcriber, including Scribe models and supported languages.

ElevenLabs provides speech-to-text for Vapi voice agents.

You can use ElevenLabs through Vapi's default integration, or connect your own account in [Integrations](/providers/integrations).

## Supported capability

| Capability     | Provider value |
| -------------- | -------------- |
| Speech-to-text | `11labs`       |

## Speech-to-text

Set `transcriber.provider` to `11labs` and `transcriber.model` to a Scribe model.

```bash
curl -X PATCH "https://api.vapi.ai/assistant/ASSISTANT_ID" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "transcriber": { "provider": "11labs", "model": "scribe_v2_realtime" }
  }'
```

For additional API configuration options, review the [`ElevenLabsTranscriber` fields](/api-reference/assistants/create#request.body.transcriber.ElevenLabsTranscriber) in the Create Assistant API reference.

| Model              | Model ID             |
| ------------------ | -------------------- |
| Scribe v1          | `scribe_v1`          |
| Scribe v2          | `scribe_v2`          |
| Scribe v2 Realtime | `scribe_v2_realtime` |
| Scribe v3 Live     | `scribe_v3_live`     |

### Keyterms

To help Scribe recognize names, product terms, and other words it might mishear, list them in `transcriber.keyterms`. Keyterms work with Scribe v2, Scribe v2 Realtime, and Scribe v3 Live. Vapi rejects `keyterms` on Scribe v1.

| Model              | Maximum terms | Maximum characters per term |
| ------------------ | ------------- | --------------------------- |
| Scribe v2          | 100           | 50                          |
| Scribe v2 Realtime | 50            | 20                          |
| Scribe v3 Live     | 50            | 20                          |

Each term can be at most five words and can't contain `<`, `>`, `{`, `}`, `[`, `]`, or `\`. Sending keyterms adds ElevenLabs' keyterm prompting rate to the transcriber cost.

```bash
curl -X PATCH "https://api.vapi.ai/assistant/ASSISTANT_ID" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "transcriber": {
      "provider": "11labs",
      "model": "scribe_v2_realtime",
      "keyterms": ["Vapi", "Acme Dental", "braces"]
    }
  }'
```

For more on improving recognition of specific terms, see [Keywords and keyterm prompting](/customization/custom-keywords#elevenlabs-keyterms).

### Multilingual transcription

Scribe v3 Live can transcribe callers who switch between languages. Set `transcriber.language` to `multi` for automatic code-switching, or set it to one primary language code.

To hint at other languages callers might speak, list them in `transcriber.languages` as ISO 639-1 codes. Vapi removes duplicate codes. In assistant overrides, send an empty array (`[]`) to clear hints inherited from the assistant.

```bash
curl -X PATCH "https://api.vapi.ai/assistant/ASSISTANT_ID" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "transcriber": {
      "provider": "11labs",
      "model": "scribe_v3_live",
      "language": "multi",
      "languages": ["en", "es"]
    }
  }'
```

The `multi` language value and the `languages` field work only with Scribe v3 Live. Vapi rejects them on other Scribe models.

### Supported languages

The following languages are supported by the current Scribe models and accepted by Vapi. See [ElevenLabs' speech-to-text documentation](https://elevenlabs.io/docs/overview/capabilities/speech-to-text/#supported-languages) for provider details.

| Language      | Language code |
| ------------- | ------------- |
| Afrikaans     | `af`          |
| Amharic       | `am`          |
| Arabic        | `ar`          |
| Armenian      | `hy`          |
| Assamese      | `as`          |
| Azerbaijani   | `az`          |
| Belarusian    | `be`          |
| Bengali       | `bn`          |
| Bosnian       | `bs`          |
| Bulgarian     | `bg`          |
| Burmese       | `my`          |
| Cantonese     | `yue`         |
| Catalan       | `ca`          |
| Chichewa      | `ny`          |
| Chinese       | `zh`          |
| Croatian      | `hr`          |
| Czech         | `cs`          |
| Danish        | `da`          |
| Dutch         | `nl`          |
| English       | `en`          |
| Estonian      | `et`          |
| Filipino      | `tl`          |
| Finnish       | `fi`          |
| French        | `fr`          |
| Fula          | `ff`          |
| Galician      | `gl`          |
| Ganda         | `lg`          |
| Georgian      | `ka`          |
| German        | `de`          |
| Greek         | `el`          |
| Gujarati      | `gu`          |
| Hausa         | `ha`          |
| Hebrew        | `he`          |
| Hindi         | `hi`          |
| Hungarian     | `hu`          |
| Icelandic     | `is`          |
| Igbo          | `ig`          |
| Indonesian    | `id`          |
| Irish         | `ga`          |
| Italian       | `it`          |
| Japanese      | `ja`          |
| Javanese      | `jv`          |
| Kannada       | `kn`          |
| Kazakh        | `kk`          |
| Khmer         | `km`          |
| Korean        | `ko`          |
| Kurdish       | `ku`          |
| Kyrgyz        | `ky`          |
| Lao           | `lo`          |
| Latvian       | `lv`          |
| Lingala       | `ln`          |
| Lithuanian    | `lt`          |
| Luxembourgish | `lb`          |
| Macedonian    | `mk`          |
| Malay         | `ms`          |
| Malayalam     | `ml`          |
| Maltese       | `mt`          |
| Marathi       | `mr`          |
| Mongolian     | `mn`          |
| Māori         | `mi`          |
| Nepali        | `ne`          |
| Norwegian     | `no`          |
| Occitan       | `oc`          |
| Odia          | `or`          |
| Pashto        | `ps`          |
| Persian       | `fa`          |
| Polish        | `pl`          |
| Portuguese    | `pt`          |
| Punjabi       | `pa`          |
| Romanian      | `ro`          |
| Russian       | `ru`          |
| Serbian       | `sr`          |
| Shona         | `sn`          |
| Sindhi        | `sd`          |
| Slovak        | `sk`          |
| Slovenian     | `sl`          |
| Somali        | `so`          |
| Spanish       | `es`          |
| Swahili       | `sw`          |
| Swedish       | `sv`          |
| Tajik         | `tg`          |
| Tamil         | `ta`          |
| Telugu        | `te`          |
| Thai          | `th`          |
| Turkish       | `tr`          |
| Ukrainian     | `uk`          |
| Urdu          | `ur`          |
| Uzbek         | `uz`          |
| Vietnamese    | `vi`          |
| Welsh         | `cy`          |
| Wolof         | `wo`          |
| Xhosa         | `xh`          |
| Yoruba        | `yo`          |
| Zulu          | `zu`          |

## Related

#### [ElevenLabs text-to-speech](/providers/voice/elevenlabs)

Configure ElevenLabs for text-to-speech.

#### [Transcriber providers](/providers/transcriber/overview)

Compare every transcriber provider Vapi supports.