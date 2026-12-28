> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# Speechmatics

> Configure Speechmatics as your Vapi assistant's transcriber and review setup guidance and supported options.

Speechmatics provides real-time multilingual transcription for Vapi assistants. You can use Vapi's managed integration or connect your own Speechmatics account in [Integrations](/providers/integrations).

## Speech-to-text

Set `transcriber.provider` to `speechmatics`. Speechmatics uses its `default` real-time model, so no `model` field is required.

```bash
curl -X PATCH "https://api.vapi.ai/assistant/ASSISTANT_ID" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "transcriber": { "provider": "speechmatics", "language": "en" }
  }'
```

For additional API configuration options, review the [`SpeechmaticsTranscriber` fields](/api-reference/assistants/create#request.body.transcriber.SpeechmaticsTranscriber) in the Create Assistant API reference.

In the [Vapi Dashboard](https://dashboard.vapi.ai), open your assistant and select the **Transcriber** card. In **Transcriber Settings**, open the **Model** menu, set **Providers** to **Speechmatics**, then select a model.

### Supported languages

The following language values are currently accepted by Vapi for this provider.

| Language            | Language code |
| ------------------- | ------------- |
| Arabic              | `ar`          |
| Arabic and English  | `ar_en`       |
| Automatic detection | `auto`        |
| Bangla              | `bn`          |
| Bashkir             | `ba`          |
| Basque              | `eu`          |
| Belarusian          | `be`          |
| Bulgarian           | `bg`          |
| Cantonese           | `yue`         |
| Catalan             | `ca`          |
| Chinese             | `cmn`         |
| Chinese and English | `cmn_en`      |
| Croatian            | `hr`          |
| Czech               | `cs`          |
| Danish              | `da`          |
| Dutch               | `nl`          |
| English             | `en`          |
| English and Malay   | `en_ms`       |
| English and Spanish | `en_es`       |
| English and Tamil   | `en_ta`       |
| Esperanto           | `eo`          |
| Estonian            | `et`          |
| Filipino            | `tl`          |
| Finnish             | `fi`          |
| French              | `fr`          |
| Galician            | `gl`          |
| German              | `de`          |
| Greek               | `el`          |
| Hebrew              | `he`          |
| Hindi               | `hi`          |
| Hungarian           | `hu`          |
| Indonesian          | `id`          |
| Interlingua         | `ia`          |
| Irish               | `ga`          |
| Italian             | `it`          |
| Japanese            | `ja`          |
| Korean              | `ko`          |
| Latvian             | `lv`          |
| Lithuanian          | `lt`          |
| Malay               | `ms`          |
| Maltese             | `mt`          |
| Marathi             | `mr`          |
| Mongolian           | `mn`          |
| Norwegian           | `no`          |
| Persian             | `fa`          |
| Polish              | `pl`          |
| Portuguese          | `pt`          |
| Romanian            | `ro`          |
| Russian             | `ru`          |
| Slovak              | `sk`          |
| Slovenian           | `sl`          |
| Spanish             | `es`          |
| Swahili             | `sw`          |
| Swedish             | `sv`          |
| Tamil               | `ta`          |
| Thai                | `th`          |
| Turkish             | `tr`          |
| Ukrainian           | `uk`          |
| Urdu                | `ur`          |
| Uyghur              | `ug`          |
| Vietnamese          | `vi`          |
| Welsh               | `cy`          |

## Related

#### [Transcribers](/providers/transcriber/overview)

Compare every speech-to-text provider Vapi supports.