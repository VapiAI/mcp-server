> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# Gladia

> Configure a Gladia transcription model, language, and provider settings for a Vapi assistant.

## Speech-to-text

Set `transcriber.provider` to `gladia`. Vapi supports Gladia's real-time transcription models, automatic or manual language selection, partial transcripts, audio enhancement, and custom vocabulary controls.

```bash
curl -X PATCH "https://api.vapi.ai/assistant/ASSISTANT_ID" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "transcriber": {
      "provider": "gladia",
      "model": "solaria-1",
      "languageBehaviour": "manual",
      "language": "en",
      "region": "us-west",
      "receivePartialTranscripts": true
    }
  }'
```

For additional API configuration options, review the [`GladiaTranscriber` fields](/api-reference/assistants/create#request.body.transcriber.GladiaTranscriber) in the Create Assistant API reference.

### Configuration

| Field                       | Required                                 | Description                                                            |
| --------------------------- | ---------------------------------------- | ---------------------------------------------------------------------- |
| `provider`                  | Yes                                      | Set to `gladia`.                                                       |
| `model`                     | No                                       | Gladia model to use. Vapi defaults to `fast`.                          |
| `languageBehaviour`         | No                                       | How Gladia selects languages. Defaults to `automatic single language`. |
| `language`                  | For manual single-language transcription | One supported language code.                                           |
| `languages`                 | For manual multilingual transcription    | An array of supported language codes.                                  |
| `region`                    | No                                       | Processing region: `us-west` or `eu-west`.                             |
| `receivePartialTranscripts` | No                                       | Set to `true` to receive partial transcripts.                          |

### Supported models

These are the Gladia models currently supported by Vapi.

| Model    | Model ID    |
| -------- | ----------- |
| Solaria  | `solaria-1` |
| Accurate | `accurate`  |
| Fast     | `fast`      |

### Language selection

| Language behavior             | Value                          | How to configure languages                                             |
| ----------------------------- | ------------------------------ | ---------------------------------------------------------------------- |
| Automatic, one language       | `automatic single language`    | Gladia detects one language for the stream. This is the Vapi default.  |
| Automatic, multiple languages | `automatic multiple languages` | Gladia can detect multiple languages in the stream.                    |
| Manual                        | `manual`                       | Set `language` for one language or `languages` for multiple languages. |

The following language codes are currently accepted by Vapi for Gladia.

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
| Javanese          | `jv`          |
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

### Transcription options

| Field                     | Type or range                | Description                                                                                    |
| ------------------------- | ---------------------------- | ---------------------------------------------------------------------------------------------- |
| `transcriptionHint`       | String, up to 600 characters | Supplies context-specific words, names, or technical terms.                                    |
| `prosody`                 | Boolean                      | Includes detected non-speech events such as laughter or music. Defaults to `false`.            |
| `audioEnhancer`           | Boolean                      | Preprocesses audio to improve accuracy at the cost of additional latency. Defaults to `false`. |
| `confidenceThreshold`     | `0` to `1`                   | Discards transcripts below the threshold. Defaults to `0.4`.                                   |
| `endpointing`             | `0.01` to `10` seconds       | Time to wait before treating speech as ended.                                                  |
| `speechThreshold`         | `0` to `1`                   | Adjusts speech-detection sensitivity.                                                          |
| `customVocabularyEnabled` | Boolean                      | Enables Gladia custom vocabulary.                                                              |
| `customVocabularyConfig`  | Object                       | Supplies vocabulary items and an optional default intensity.                                   |

## Related

#### [Transcribers](/providers/transcriber/overview)

Compare every speech-to-text provider Vapi supports.

#### [Gladia documentation](https://docs.gladia.io/)

Learn more about Gladia's transcription API.