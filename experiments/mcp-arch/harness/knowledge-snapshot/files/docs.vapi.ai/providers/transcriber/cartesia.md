> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# Cartesia

> Configure Cartesia as your Vapi assistant's transcriber, including supported languages and transcription options.

Cartesia provides speech-to-text for Vapi voice agents.

You can use Cartesia through Vapi's default integration, or connect your own account in [Integrations](/providers/integrations).

## Supported capability

| Capability     | Provider value |
| -------------- | -------------- |
| Speech-to-text | `cartesia`     |

## Speech-to-text

Set `transcriber.provider` to `cartesia` and `transcriber.model` to a Cartesia model.

```bash
curl -X PATCH "https://api.vapi.ai/assistant/ASSISTANT_ID" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "transcriber": { "provider": "cartesia", "model": "ink-whisper" }
  }'
```

For additional API configuration options, review the [`CartesiaTranscriber` fields](/api-reference/assistants/create#request.body.transcriber.CartesiaTranscriber) in the Create Assistant API reference.

| Model       | Model ID      |
| ----------- | ------------- |
| Ink Whisper | `ink-whisper` |

### Supported languages

The following language codes are currently accepted by Vapi for Cartesia. See Cartesia's [Ink Whisper API reference](https://docs.cartesia.ai/api-reference/stt/transcribe) for current provider details.

| Language          | Language code |
| ----------------- | ------------- |
| Afrikaans         | `af`          |
| Albanian          | `sq`          |
| Amharic           | `am`          |
| Arabic            | `ar`          |
| Armenian          | `hy`          |
| Assamese          | `as`          |
| Azerbaijani       | `az`          |
| Bashkir           | `ba`          |
| Basque            | `eu`          |
| Belarusian        | `be`          |
| Bengali           | `bn`          |
| Bosnian           | `bs`          |
| Breton            | `br`          |
| Bulgarian         | `bg`          |
| Cantonese         | `yue`         |
| Catalan           | `ca`          |
| Chinese           | `zh`          |
| Croatian          | `hr`          |
| Czech             | `cs`          |
| Danish            | `da`          |
| Dutch             | `nl`          |
| English           | `en`          |
| Estonian          | `et`          |
| Faroese           | `fo`          |
| Finnish           | `fi`          |
| French            | `fr`          |
| Galician          | `gl`          |
| Georgian          | `ka`          |
| German            | `de`          |
| Greek             | `el`          |
| Gujarati          | `gu`          |
| Haitian Creole    | `ht`          |
| Hausa             | `ha`          |
| Hawaiian          | `haw`         |
| Hebrew            | `he`          |
| Hindi             | `hi`          |
| Hungarian         | `hu`          |
| Icelandic         | `is`          |
| Indonesian        | `id`          |
| Italian           | `it`          |
| Japanese          | `ja`          |
| Javanese          | `jw`          |
| Kannada           | `kn`          |
| Kazakh            | `kk`          |
| Khmer             | `km`          |
| Korean            | `ko`          |
| Lao               | `lo`          |
| Latin             | `la`          |
| Latvian           | `lv`          |
| Lingala           | `ln`          |
| Lithuanian        | `lt`          |
| Luxembourgish     | `lb`          |
| Macedonian        | `mk`          |
| Malagasy          | `mg`          |
| Malay             | `ms`          |
| Malayalam         | `ml`          |
| Maltese           | `mt`          |
| Maori             | `mi`          |
| Marathi           | `mr`          |
| Mongolian         | `mn`          |
| Myanmar (Burmese) | `my`          |
| Nepali            | `ne`          |
| Norwegian         | `no`          |
| Norwegian Nynorsk | `nn`          |
| Occitan           | `oc`          |
| Pashto            | `ps`          |
| Persian           | `fa`          |
| Polish            | `pl`          |
| Portuguese        | `pt`          |
| Punjabi           | `pa`          |
| Romanian          | `ro`          |
| Russian           | `ru`          |
| Sanskrit          | `sa`          |
| Serbian           | `sr`          |
| Shona             | `sn`          |
| Sindhi            | `sd`          |
| Sinhala           | `si`          |
| Slovak            | `sk`          |
| Slovenian         | `sl`          |
| Somali            | `so`          |
| Spanish           | `es`          |
| Sundanese         | `su`          |
| Swahili           | `sw`          |
| Swedish           | `sv`          |
| Tagalog           | `tl`          |
| Tajik             | `tg`          |
| Tamil             | `ta`          |
| Tatar             | `tt`          |
| Telugu            | `te`          |
| Thai              | `th`          |
| Tibetan           | `bo`          |
| Turkish           | `tr`          |
| Turkmen           | `tk`          |
| Ukrainian         | `uk`          |
| Urdu              | `ur`          |
| Uzbek             | `uz`          |
| Vietnamese        | `vi`          |
| Welsh             | `cy`          |
| Yiddish           | `yi`          |
| Yoruba            | `yo`          |

## Related

#### [Cartesia text-to-speech](/providers/voice/cartesia)

Configure Cartesia for text-to-speech.

#### [Transcriber providers](/providers/transcriber/overview)

Compare every transcriber provider Vapi supports.