> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# Azure

> Configure Azure Speech as your Vapi assistant's text-to-speech provider and select an Azure voice.

Azure provides text-to-speech for Vapi voice agents.

You can use Azure through Vapi's default integration, or connect your own account in [Integrations](/providers/integrations). For Azure OpenAI language models, see [Azure OpenAI](/providers/model/azure-openai).

## Supported capability

| Capability     | Provider value |
| -------------- | -------------- |
| Text-to-speech | `azure`        |

## Text-to-speech

Set `voice.provider` to `azure` and `voice.voiceId` to a voice. Azure offers many voices, you can browse and copy a voice's ID from the [Voice Library](/providers/voice/overview); the default voice is `andrew`.

```bash
curl -X PATCH "https://api.vapi.ai/assistant/ASSISTANT_ID" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "voice": { "provider": "azure", "voiceId": "andrew" }
  }'
```

For additional API configuration options, review the [`AzureVoice` fields](/api-reference/assistants/create#request.body.voice.AzureVoice) in the Create Assistant API reference.

## Supported languages

Language is set by the voice you choose. Each Azure neural voice is tied to a specific locale, so selecting a `voiceId` determines the spoken language. There is no separate language setting for Azure text-to-speech. Browse voices by language and copy a `voiceId` from the [Voice Library](/providers/voice/overview).

## Related

#### [Azure speech-to-text](/providers/transcriber/azure)

Configure Azure for speech-to-text.

#### [Voice providers](/providers/voice/overview)

Compare every voice provider Vapi supports.