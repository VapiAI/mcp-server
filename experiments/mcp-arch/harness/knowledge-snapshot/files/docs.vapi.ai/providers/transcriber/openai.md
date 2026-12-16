> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# OpenAI

> Configure OpenAI as your Vapi assistant's transcriber, including transcription models and supported languages.

OpenAI provides speech-to-text for Vapi voice agents.

You can use OpenAI through Vapi's default integration, or connect your own account in [Integrations](/providers/integrations).

## Supported capability

| Capability     | Provider value |
| -------------- | -------------- |
| Speech-to-text | `openai`       |

## Speech-to-text

Set `transcriber.provider` to `openai` and `transcriber.model` to a transcription model.

```bash
curl -X PATCH "https://api.vapi.ai/assistant/ASSISTANT_ID" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "transcriber": { "provider": "openai", "model": "gpt-4o-transcribe" }
  }'
```

For additional API configuration options, review the [`OpenAITranscriber` fields](/api-reference/assistants/create#request.body.transcriber.OpenAITranscriber) in the Create Assistant API reference.

| Model                  | Model ID                 |
| ---------------------- | ------------------------ |
| GPT Transcribe         | `gpt-transcribe`         |
| GPT-4o Transcribe      | `gpt-4o-transcribe`      |
| GPT-4o Mini Transcribe | `gpt-4o-mini-transcribe` |

### Keywords and prompt

Two optional fields guide transcription:

* **[`keywords`](/api-reference/assistants/create#request.body.transcriber.OpenAITranscriber.keywords)**: An array of words and phrases the model should recognize, such as names, brands, and product terms. Supported only by `gpt-transcribe`. Each keyword is one line and can't contain `<` or `>`. Up to 16,384 keywords.
* **[`prompt`](/api-reference/assistants/create#request.body.transcriber.OpenAITranscriber.prompt)**: Free-text context for the transcription, such as the topic of the call or the expected vocabulary. Supported by all three models. Up to 8,192 characters for `gpt-transcribe`, and 1,024 for `gpt-4o-transcribe` and `gpt-4o-mini-transcribe`.

```bash
curl -X PATCH "https://api.vapi.ai/assistant/ASSISTANT_ID" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "transcriber": {
      "provider": "openai",
      "model": "gpt-transcribe",
      "keywords": ["Vapi", "Acme Dental", "braces"],
      "prompt": "A patient calling a dental office to book or change an appointment."
    }
  }'
```

> **Note**
>
> Digit formatting can differ by model. The `gpt-transcribe` model may write spoken digit strings as words (for example, "four seven two"), where `gpt-4o-transcribe` and `gpt-4o-mini-transcribe` may write them as digits ("472"). Don't rely on either format.

For keyword options on other transcribers, see [Keywords and keyterm prompting](/customization/custom-keywords).

### Supported languages

The following language values are currently accepted by Vapi for this provider.

| Language    | Language code |
| ----------- | ------------- |
| Afrikaans   | `af`          |
| Arabic      | `ar`          |
| Armenian    | `hy`          |
| Azerbaijani | `az`          |
| Belarusian  | `be`          |
| Bosnian     | `bs`          |
| Bulgarian   | `bg`          |
| Catalan     | `ca`          |
| Chinese     | `zh`          |
| Croatian    | `hr`          |
| Czech       | `cs`          |
| Danish      | `da`          |
| Dutch       | `nl`          |
| English     | `en`          |
| Estonian    | `et`          |
| Filipino    | `tl`          |
| Finnish     | `fi`          |
| French      | `fr`          |
| Galician    | `gl`          |
| German      | `de`          |
| Greek       | `el`          |
| Hebrew      | `he`          |
| Hindi       | `hi`          |
| Hungarian   | `hu`          |
| Icelandic   | `is`          |
| Indonesian  | `id`          |
| Italian     | `it`          |
| Japanese    | `ja`          |
| Kannada     | `kn`          |
| Kazakh      | `kk`          |
| Korean      | `ko`          |
| Latvian     | `lv`          |
| Lithuanian  | `lt`          |
| Macedonian  | `mk`          |
| Malay       | `ms`          |
| Marathi     | `mr`          |
| Māori       | `mi`          |
| Nepali      | `ne`          |
| Norwegian   | `no`          |
| Persian     | `fa`          |
| Polish      | `pl`          |
| Portuguese  | `pt`          |
| Romanian    | `ro`          |
| Russian     | `ru`          |
| Serbian     | `sr`          |
| Slovak      | `sk`          |
| Slovenian   | `sl`          |
| Spanish     | `es`          |
| Swahili     | `sw`          |
| Swedish     | `sv`          |
| Tamil       | `ta`          |
| Thai        | `th`          |
| Turkish     | `tr`          |
| Ukrainian   | `uk`          |
| Urdu        | `ur`          |
| Vietnamese  | `vi`          |
| Welsh       | `cy`          |

## Related

#### [OpenAI language models](/providers/model/openai)

Configure OpenAI for language models.

#### [OpenAI text-to-speech](/providers/voice/openai)

Configure OpenAI for text-to-speech.

#### [Transcriber providers](/providers/transcriber/overview)

Compare every transcriber provider Vapi supports.