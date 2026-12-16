> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# Multilingual support

> Configure multilingual voice AI agents with automatic language detection, cross-language conversation, and localized voices

## Overview

Configure your voice assistant to communicate in multiple languages with automatic language detection, native voice quality, and cultural context awareness.

**In this guide, you'll learn to:**

* Set up automatic language detection for speech recognition
* Configure multilingual voice synthesis
* Design language-aware system prompts
* Test and optimize multilingual performance

> **Note**
>
> **Multilingual Support:** Multiple providers support automatic language detection. **Deepgram** (Nova 3 with "Multi" setting), **Google STT** (with "Multilingual" setting), and **Gladia** (automatic language detection) all offer seamless multilingual conversations.

## Configure automatic language detection

Set up your transcriber to automatically detect and process multiple languages.

#### Dashboard

1. Navigate to **Assistants** in your [Vapi Dashboard](https://dashboard.vapi.ai/)
2. Create a new assistant or edit an existing one
3. In the **Transcriber** section:
   * **Provider**: Select `Deepgram` (recommended), `Google`, or `Gladia`
   * **Model**: For Deepgram, choose `Nova 3`; for Google, choose `Gemini 3.8 Flash`; for Gladia, choose `Solaria`
   * **Language / Mode**: Set `Multi` (Deepgram), `Multilingual` (Google), or choose the language you want to transcribe (Gladia)
4. **Other providers**: May require a single language and not auto-detect
5. Select **Publish**, review the changes, select **Next**, then select **Publish** to apply the draft.

#### TypeScript (Server SDK)

```typescript
import { VapiClient } from "@vapi-ai/server-sdk";

const vapi = new VapiClient({ token: "YOUR_VAPI_API_KEY" });

// Recommended: Deepgram for multilingual support
const assistant = await vapi.assistants.create({
  name: "Multilingual Assistant",
  transcriber: {
    provider: "deepgram",
    model: "nova-3",
    language: "multi"
  }
});

// Alternative: Google for multilingual support
const googleMultilingual = {
  provider: "google",
  model: "gemini-3.8-flash",
  language: "Multilingual"
};
```

#### Python (Server SDK)

```python
from vapi import Vapi
import os

client = Vapi(token=os.getenv("VAPI_API_KEY"))

# Recommended: Deepgram for multilingual support
assistant = client.assistants.create(
    name="Multilingual Assistant",
    transcriber={
        "provider": "deepgram",
        "model": "nova-3",
        "language": "multi"
    }
)

# Alternative: Google for multilingual support
google_multilingual = {
    "provider": "google",
    "model": "gemini-3.8-flash",
    "language": "Multilingual"
}
```

#### cURL

```bash
# Recommended: Deepgram for multilingual support
curl -X POST "https://api.vapi.ai/assistant" \
     -H "Authorization: Bearer $VAPI_API_KEY" \
     -H "Content-Type: application/json" \
     -d '{
       "name": "Multilingual Assistant",
       "transcriber": {
         "provider": "deepgram",
         "model": "nova-3",
         "language": "multi"
       }
     }'

# Alternative: Google for multilingual support
curl -X POST "https://api.vapi.ai/assistant" \
     -H "Authorization: Bearer $VAPI_API_KEY" \
     -H "Content-Type: application/json" \
     -d '{
       "transcriber": {
         "provider": "google",
         "model": "gemini-3.8-flash",
         "language": "Multilingual"
       }
     }'
```

> **Note**
>
> **Provider Performance:** **Deepgram** offers the best balance of speed and multilingual accuracy. **Google** provides broader language support but may be slower. **Gladia** offers excellent automatic language recognition and code-switching with strong accuracy reported by customers. All three support automatic language detection within conversations.

## Read detected languages

Final caller `transcript` messages sent to your server or client can include `detectedLanguages`: a deduplicated list of canonical language codes reported by the transcriber, such as `["en", "nl"]` or `["en-US"]`. For example, a transcript webhook can contain:

```json
{
  "message": {
    "type": "transcript",
    "role": "user",
    "transcriptType": "final",
    "transcript": "Goedemorgen.",
    "detectedLanguages": ["nl"]
  }
}
```

Deepgram multilingual reports these languages. Reson8 Turns also reports them for organizations with Reson8 access. The field is omitted from partial/interim and assistant transcripts, and when the provider returns no valid language code. It does not use configured language defaults or guarantee a complete list of languages spoken during the call.

Saved caller messages include the codes at `artifact.messages[].metadata.detectedLanguages` in the end-of-call report and the response from `GET /call/{id}`. When caller transcript fragments are merged into one saved message, their language codes are combined without duplicates.

## Set up multilingual voices

Configure your assistant to use appropriate voices for each detected language.

#### Dashboard

1. In the **Voice** section of your assistant:
   * **Provider**: Select `Azure` (best multilingual coverage)
   * **Voice**: Choose `multilingual-auto` for automatic voice selection
2. To add backup voices for a primary-voice failure, open the **Advanced** tab, expand **Fallbacks**, and select **Add** under **Fallback Voices**. Fallback voices are used when the primary voice fails; they do not select a voice based on the caller's language.
3. Select **Publish**, review the changes, select **Next**, then select **Publish** to apply the draft.

#### TypeScript (Server SDK)

```typescript
// Option 1: Automatic voice selection (recommended)
const voice = {
  provider: "azure",
  voiceId: "multilingual-auto"
};

// Option 2: Specific voices with fallbacks
const voiceWithFallbacks = {
  provider: "azure",
  voiceId: "en-US-AriaNeural", // Primary voice
  fallbackPlan: {
    voices: [
      { provider: "azure", voiceId: "es-ES-ElviraNeural" },
      { provider: "azure", voiceId: "fr-FR-DeniseNeural" },
      { provider: "azure", voiceId: "de-DE-KatjaNeural" }
    ]
  }
};

await vapi.assistants.update(assistantId, { voice });
```

#### Python (Server SDK)

```python
# Option 1: Automatic voice selection (recommended)
voice = {
    "provider": "azure",
    "voiceId": "multilingual-auto"
}

# Option 2: Specific voices with fallbacks
voice_with_fallbacks = {
    "provider": "azure",
    "voiceId": "en-US-AriaNeural",  # Primary voice
    "fallbackPlan": {
        "voices": [
            {"provider": "azure", "voiceId": "es-ES-ElviraNeural"},
            {"provider": "azure", "voiceId": "fr-FR-DeniseNeural"},
            {"provider": "azure", "voiceId": "de-DE-KatjaNeural"}
        ]
    }
}

client.assistants.update(assistant_id, voice=voice)
```

#### cURL

```bash
curl -X PATCH "https://api.vapi.ai/assistant/YOUR_ASSISTANT_ID" \
     -H "Authorization: Bearer $VAPI_API_KEY" \
     -H "Content-Type: application/json" \
     -d '{
       "voice": {
         "provider": "azure",
         "voiceId": "multilingual-auto"
       }
     }'
```

> **Note**
>
> Vapi Voices V2 can select the synthesis language automatically. Set `voice.provider` to `vapi`, `voice.version` to `2`, and `voice.language` to `auto`:
>
> ```json
> {
>   "voice": {
>     "provider": "vapi",
>     "voiceId": "Elliot",
>     "version": 2,
>     "language": "auto"
>   }
> }
> ```

> **Note**
>
> **Voice Provider Support:** Unlike transcription, all major voice providers (Azure, ElevenLabs, OpenAI, etc.) support multiple languages. Azure offers the most comprehensive coverage with 400+ voices across 140+ languages.

## Configure language-aware prompts

Create system prompts that explicitly list supported languages and handle multiple languages gracefully.

#### Dashboard

1. In the **Model** section, update your system prompt to explicitly list supported languages:

```text
You are a helpful assistant that can communicate in English, Spanish, and French.

Language Instructions:
- You can speak and understand: English, Spanish, and French
- Automatically detect and respond in the user's language
- Switch languages seamlessly when the user changes languages
- Maintain consistent personality across all languages
- Use culturally appropriate greetings and formality levels

If a user speaks a language other than English, Spanish, or French, politely explain that you only support these three languages and ask them to continue in one of them.
```

2. Select **Publish**, review the changes, select **Next**, then select **Publish** to apply the draft.

#### TypeScript (Server SDK)

```typescript
const systemPrompt = `You are a helpful assistant that can communicate in English, Spanish, and French.

Language Instructions:
- You can speak and understand: English, Spanish, and French
- Automatically detect and respond in the user's language
- Switch languages seamlessly when the user changes languages
- Maintain consistent personality across all languages
- Use culturally appropriate greetings and formality levels

If a user speaks a language other than English, Spanish, or French, politely explain that you only support these three languages and ask them to continue in one of them.`;

const model = {
  provider: "openai",
  model: "gpt-6-luna",
  reasoningEffort: "none",
  messages: [
    {
      role: "system",
      content: systemPrompt
    }
  ]
};

await vapi.assistants.update(assistantId, { model });
```

#### Python (Server SDK)

```python
system_prompt = """You are a helpful assistant that can communicate in English, Spanish, and French.

Language Instructions:
- You can speak and understand: English, Spanish, and French
- Automatically detect and respond in the user's language
- Switch languages seamlessly when the user changes languages
- Maintain consistent personality across all languages
- Use culturally appropriate greetings and formality levels

If a user speaks a language other than English, Spanish, or French, politely explain that you only support these three languages and ask them to continue in one of them."""

model = {
    "provider": "openai",
    "model": "gpt-6-luna",
    "reasoningEffort": "none",
    "messages": [
        {
            "role": "system",
            "content": system_prompt
        }
    ]
}

client.assistants.update(assistant_id, model=model)
```

#### cURL

```bash
curl -X PATCH "https://api.vapi.ai/assistant/YOUR_ASSISTANT_ID" \
     -H "Authorization: Bearer $VAPI_API_KEY" \
     -H "Content-Type: application/json" \
     -d '{
       "model": {
         "provider": "openai",
         "model": "gpt-6-luna",
         "reasoningEffort": "none",
         "messages": [
           {
             "role": "system",
             "content": "You are a helpful assistant that can communicate in English, Spanish, and French..."
           }
         ]
       }
     }'
```

> **Warning**
>
> **Critical for Multilingual Success:** You must explicitly list the supported languages in your system prompt. Assistants struggle to understand they can speak multiple languages without this explicit instruction.

## Add multilingual greetings

Configure greeting messages that work across multiple languages.

#### Dashboard

1. In the **First message** field, enter a multilingual greeting:

```text
Hello! I can assist you in English, Spanish, or French. How can I help you today?
```

2. Select **Publish**, review the changes, select **Next**, then select **Publish** to apply the draft.

#### TypeScript (Server SDK)

```typescript
// Simple multilingual greeting
const firstMessage = "Hello! I can assist you in English, Spanish, or French. How can I help you today?";

// Language-specific greetings (advanced)
const multilingualGreeting = {
  contents: [
    {
      type: "text",
      text: "Hello! How can I help you today?",
      language: "en"
    },
    {
      type: "text",
      text: "¡Hola! ¿Cómo puedo ayudarte hoy?",
      language: "es"
    },
    {
      type: "text",
      text: "Bonjour! Comment puis-je vous aider?",
      language: "fr"
    }
  ]
};

await vapi.assistants.update(assistantId, { firstMessage });
```

#### Python (Server SDK)

```python
# Simple multilingual greeting
first_message = "Hello! I can assist you in English, Spanish, or French. How can I help you today?"

# Language-specific greetings (advanced)
multilingual_greeting = {
    "contents": [
        {
            "type": "text",
            "text": "Hello! How can I help you today?",
            "language": "en"
        },
        {
            "type": "text",
            "text": "¡Hola! ¿Cómo puedo ayudarte hoy?",
            "language": "es"
        },
        {
            "type": "text",
            "text": "Bonjour! Comment puis-je vous aider?",
            "language": "fr"
        }
    ]
}

client.assistants.update(assistant_id, first_message=first_message)
```

#### cURL

```bash
curl -X PATCH "https://api.vapi.ai/assistant/YOUR_ASSISTANT_ID" \
     -H "Authorization: Bearer $VAPI_API_KEY" \
     -H "Content-Type: application/json" \
     -d '{
       "firstMessage": "Hello! I can assist you in English, Spanish, or French. How can I help you today?"
     }'
```

## Test your multilingual assistant

Validate your configuration with different languages and scenarios.

| Check             | Coverage                                                                                                                                                        |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Evals             | Check the next response or routing decision in each supported language, including when the caller changes language. These checks don't test speech recognition. |
| Voice Simulations | Run representative customer journeys in each language and with mixed-language input. Repeat critical cases and listen to recordings.                            |
| Controlled calls  | Ask native speakers to review understanding, pronunciation, and turn-taking on the real phone path. Synthetic voices aren't complete accent or noise coverage.  |

Use [plan test coverage](/test/plan-test-coverage) to prioritize the languages and journeys your customers depend on. Review both failed and passing calls.

#### Dashboard

1. Select **Talk** in the assistant header to start a Dashboard test call.
2. Test these scenarios:
   * Start conversations in different languages
   * Switch languages mid-conversation
   * Use mixed-language input
3. Monitor the **Call Analytics** for:
   * Language detection accuracy
   * Voice quality consistency
   * Response appropriateness
4. Adjust configuration based on test results

#### TypeScript (Server SDK)

```typescript
// Create test call
const testCall = await vapi.calls.create({
  assistantId: "your-multilingual-assistant-id",
  customer: {
    number: "+1234567890"
  }
});

// Monitor call events
vapi.on('call-end', (event) => {
  console.log('Language detection results:', event.transcript);
  console.log('Call summary:', event.summary);
});
```

#### Python (Server SDK)

```python
# Create test call
test_call = client.calls.create(
    assistant_id="your-multilingual-assistant-id",
    customer={
        "number": "+1234567890"
    }
)

# Retrieve call details for analysis
call_details = client.calls.get(test_call.id)
print(f"Language detection: {call_details.transcript}")
```

#### cURL

```bash
# Create test call
curl -X POST "https://api.vapi.ai/call" \
     -H "Authorization: Bearer $VAPI_API_KEY" \
     -H "Content-Type: application/json" \
     -d '{
       "assistantId": "your-multilingual-assistant-id",
       "customer": {
         "number": "+1234567890"
       }
     }'
```

## Provider capabilities (Accurate as of testing)

### Speech Recognition (Transcription)

| Provider           | Multilingual Support  | Languages                                                                      | Notes                                                                                        |
| ------------------ | --------------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| **Deepgram**       | ✅ Full auto-detection | [See supported languages](/providers/transcriber/deepgram#supported-languages) | **Recommended**: Nova 3 with "Multi" language setting                                        |
| **Google STT**     | ✅ Full auto-detection | 125+                                                                           | Latest models with "Multilingual" language setting                                           |
| **Gladia**         | ✅ Full auto-detection | 110+                                                                           | Supports automatic language detection and code-switching                                     |
| **AssemblyAI**     | ✅ Full auto-detection | 32                                                                             | Set `speechModel` to `universal-3-6-pro` for automatic language detection and code-switching |
| **Azure STT**      | ❌ Single language     | 100+                                                                           | Many languages, but no auto-detection                                                        |
| **OpenAI Whisper** | ❌ Single language     | 90+                                                                            | Many languages, but no auto-detection                                                        |
| **Speechmatics**   | ❌ Single language     | 50+                                                                            | Many languages, but no auto-detection                                                        |

### Voice Synthesis (Text-to-Speech)

| Provider       | Languages | Multilingual Voice Selection | Best For                                        |
| -------------- | --------- | ---------------------------- | ----------------------------------------------- |
| **Vapi**       | 40+       | ✅ Automatic                  | Curated voices with built-in language detection |
| **Azure**      | 140+      | ✅ Automatic                  | Maximum language coverage                       |
| **ElevenLabs** | 30+       | ✅ Automatic                  | Premium voice quality                           |
| **OpenAI TTS** | 50+       | ✅ Automatic                  | Consistent quality across languages             |

## Common challenges and solutions

#### Language detection is inaccurate

**Solutions:**

* Use AssemblyAI Universal 3.6 Pro (`speechModel: "universal-3-6-pro"`), Deepgram (Nova 3 with "Multi"), Google STT (with "Multilingual"), or Gladia (automatic language detection)
* Ensure high-quality audio input for better detection accuracy
* Test with native speakers of target languages
* Consider provider-specific language combinations for optimal results

#### Assistant doesn't realize it can speak multiple languages

**Solutions:**

* **Explicitly list all supported languages** in your system prompt
* Include language capabilities in the assistant's instructions
* Test the prompt with multilingual conversations
* Avoid generic "multilingual" statements without specifics

#### Transcription is too slow

**Solutions:**

* Use Deepgram Nova 3 for optimal speed and multilingual support
* For Google STT, use latest models for better performance
* Consider the speed vs accuracy tradeoff for your use case
* Optimize audio quality and format to improve processing speed

#### Voice quality varies between languages

**Solutions:**

* Test different voice providers for each language
* Use Azure for maximum language coverage
* Configure fallback voices as backup options
* Consider premium providers for key languages

## Next steps

Now that you have multilingual support configured:

* **[Build a complete multilingual agent](/assistants/examples/multilingual-agent):** Follow our step-by-step implementation guide
* **[Custom voices](/customization/custom-voices/custom-voice):** Set up region-specific custom voices
* **[System prompting](/prompting-guide):** Design effective multilingual prompts
* **[Call analysis](/assistants/call-analysis):** Monitor language performance and usage