> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# Google

> Configure Google as your Vapi assistant's transcriber, including Gemini transcription models and supported languages.

Google provides speech-to-text for Vapi voice agents.

You can use Google through Vapi's default integration, or connect your own account in [Integrations](/providers/integrations).

## Supported capability

| Capability     | Provider value |
| -------------- | -------------- |
| Speech-to-text | `google`       |

## Speech-to-text

Set `transcriber.provider` to `google` and `transcriber.model` to a Gemini model.

```bash
curl -X PATCH "https://api.vapi.ai/assistant/ASSISTANT_ID" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "transcriber": { "provider": "google", "model": "gemini-2.5-flash" }
  }'
```

For additional API configuration options, review the [`GoogleTranscriber` fields](/api-reference/assistants/create#request.body.transcriber.GoogleTranscriber) in the Create Assistant API reference.

| Model                 | Model ID                |
| --------------------- | ----------------------- |
| Gemini 3.1 Flash Lite | `gemini-3.1-flash-lite` |
| Gemini 2.5 Flash      | `gemini-2.5-flash`      |

When `transcriber.model` is omitted, Vapi uses `gemini-3.1-flash-lite`. Vapi defaults Google transcription to English. Set `transcriber.language` to `Multilingual` to use multilingual transcription; the value is case-sensitive. Google's [available languages](https://ai.google.dev/gemini-api/docs/models/gemini#available-languages) describe provider-level coverage, while the table below contains the language values accepted by Vapi.

### Supported languages

The following language values are currently accepted by Vapi for this provider.

| Language     | Language value |
| ------------ | -------------- |
| Arabic       | `Arabic`       |
| Bengali      | `Bengali`      |
| Bulgarian    | `Bulgarian`    |
| Chinese      | `Chinese`      |
| Croatian     | `Croatian`     |
| Czech        | `Czech`        |
| Danish       | `Danish`       |
| Dutch        | `Dutch`        |
| English      | `English`      |
| Estonian     | `Estonian`     |
| Finnish      | `Finnish`      |
| French       | `French`       |
| German       | `German`       |
| Greek        | `Greek`        |
| Hebrew       | `Hebrew`       |
| Hindi        | `Hindi`        |
| Hungarian    | `Hungarian`    |
| Indonesian   | `Indonesian`   |
| Italian      | `Italian`      |
| Japanese     | `Japanese`     |
| Korean       | `Korean`       |
| Latvian      | `Latvian`      |
| Lithuanian   | `Lithuanian`   |
| Multilingual | `Multilingual` |
| Norwegian    | `Norwegian`    |
| Polish       | `Polish`       |
| Portuguese   | `Portuguese`   |
| Romanian     | `Romanian`     |
| Russian      | `Russian`      |
| Serbian      | `Serbian`      |
| Slovak       | `Slovak`       |
| Slovenian    | `Slovenian`    |
| Spanish      | `Spanish`      |
| Swahili      | `Swahili`      |
| Swedish      | `Swedish`      |
| Thai         | `Thai`         |
| Turkish      | `Turkish`      |
| Ukrainian    | `Ukrainian`    |
| Vietnamese   | `Vietnamese`   |

## Related

#### [Google language models](/providers/model/gemini)

Configure Google for language models.

#### [Transcriber providers](/providers/transcriber/overview)

Compare every transcriber provider Vapi supports.