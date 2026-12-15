> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# Deepgram

> Configure Deepgram as your Vapi assistant's text-to-speech provider and select a Deepgram Aura voice.

Deepgram provides text-to-speech for Vapi voice agents.

You can use Deepgram through Vapi's default integration, or connect your own account in [Integrations](/providers/integrations).

## Supported capability

| Capability     | Provider value |
| -------------- | -------------- |
| Text-to-speech | `deepgram`     |

## Text-to-speech

Set `voice.provider` to `deepgram` and `voice.voiceId` to a Deepgram Aura voice. Browse and copy a voice's ID from the [Voice Library](/providers/voice/overview); the default voice is `asteria`.

```bash
curl -X PATCH "https://api.vapi.ai/assistant/ASSISTANT_ID" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "voice": { "provider": "deepgram", "voiceId": "asteria" }
  }'
```

For additional API configuration options, review the [`DeepgramVoice` fields](/api-reference/assistants/create#request.body.voice.DeepgramVoice) in the Create Assistant API reference.

### Supported models and languages

| Model  | Supported languages      |
| ------ | ------------------------ |
| Aura   | English                  |
| Aura-2 | English, Spanish, German |

Because Deepgram offers more than 12 voices, use the [Voice Library](/providers/voice/overview) to browse every voice currently available to your organization and copy its `voiceId`. You can also review [Deepgram's voice catalog](https://developers.deepgram.com/docs/tts-models).

## Related

#### [Deepgram speech-to-text](/providers/transcriber/deepgram)

Configure Deepgram for speech-to-text.

#### [Voice providers](/providers/voice/overview)

Compare every voice provider Vapi supports.