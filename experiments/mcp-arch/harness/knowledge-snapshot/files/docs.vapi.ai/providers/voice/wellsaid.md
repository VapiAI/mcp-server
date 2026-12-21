> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# WellSaid

> Connect WellSaid Labs to Vapi to use its studio-quality text-to-speech voices for your voice agent. Covers the models and how to select a voice in the API.

WellSaid is a text-to-speech provider you can use for your voice agent's voice. Connect WellSaid to use its voices on a Vapi assistant. This page covers what WellSaid is and how to select a voice.

## What is WellSaid

WellSaid Labs is a text-to-speech provider that produces studio-quality synthetic voices. On Vapi, you select a WellSaid voice for an assistant.

You can use WellSaid through Vapi's default integration, or use your own WellSaid account by connecting it in [Integrations](/providers/integrations).

## Text-to-speech

Set `voice.provider` to `wellsaid`, `voice.model` to a WellSaid model (`caruso` or `legacy`), and `voice.voiceId` to a voice. WellSaid offers many voices, you can browse and copy a voice's ID from the [Voice Library](/providers/voice/overview).

```bash
curl -X PATCH "https://api.vapi.ai/assistant/ASSISTANT_ID" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "voice": { "provider": "wellsaid", "model": "caruso", "voiceId": "3" }
  }'
```

For additional API configuration options, review the [`WellSaidVoice` fields](/api-reference/assistants/create#request.body.voice.WellSaidVoice) in the Create Assistant API reference.

## Supported languages

WellSaid Labs text-to-speech has no separate language setting. Language is determined by the selected voice. Browse voices in the [Voice Library](/providers/voice/overview).

## Related

#### [Voices](/providers/voice/overview)

Compare every text-to-speech provider Vapi supports.