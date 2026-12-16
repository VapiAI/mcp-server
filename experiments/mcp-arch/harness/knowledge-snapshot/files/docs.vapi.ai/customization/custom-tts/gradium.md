> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# Gradium

> Connect the Gradium text-to-speech API to Vapi through a custom voice endpoint.

[Gradium](https://gradium.ai) builds real-time audio models, including streaming text-to-speech with instant voice cloning. You connect it through a [custom voice](/customization/custom-voices/custom-tts) endpoint: a small server that receives the text Vapi wants spoken and streams raw PCM back.

> **Note**
>
> A Gradium account and API key are required.

#### Build the endpoint

Gradium's [Vapi integration guide](https://docs.gradium.ai/integrations/agent-frameworks/vapi) has the complete endpoint, including the SDK setup and streaming loop.

Read `message.sampleRate` on each request and synthesize at that rate. Vapi expects raw 16-bit little-endian mono PCM at exactly the rate it asked for, streamed as it is produced.

#### Point your assistant at it

Host the endpoint somewhere Vapi can reach over HTTPS, then reference it
with a [custom credential](/server-url/server-authentication) so Vapi can
authenticate to it:

```json
{
  "voice": {
    "provider": "custom-voice",
    "server": {
      "url": "https://your-server.com/vapi/tts",
      "credentialId": "cred_tts_auth_123"
    }
  }
}
```

Start a call and your assistant speaks with your Gradium voice.

## Troubleshooting

| Symptom                                        | Fix                                                                                                                                     |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Audio plays at the wrong speed or pitch        | Synthesize at the rate in `message.sampleRate`, and return mono 16-bit little-endian PCM with no WAV header                             |
| Voice or pronunciation edits don't take effect | Vapi caches custom voice audio. Set `"cachingEnabled": false` on the `voice` object while iterating                                     |
| Long pause before the first word               | A new connection per sentence. Pool them as shown in [Gradium's Vapi guide](https://docs.gradium.ai/integrations/agent-frameworks/vapi) |

## Related

#### [Gradium Vapi guide](https://docs.gradium.ai/integrations/agent-frameworks/vapi)

The full endpoint, tuning, and configuration reference.

#### [Gradium speech-to-text](/customization/custom-transcriber/gradium)

Use Gradium as a custom transcriber.