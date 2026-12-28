> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# OpenAI Realtime

> Build Vapi voice assistants on OpenAI's Realtime speech-to-speech models for low latency, covering model choice, configuration, and production best practices.

## Overview

OpenAI’s Realtime API enables developers to use a native speech-to-speech model. Unlike other Vapi configurations which orchestrate a transcriber, model and voice API to simulate speech-to-speech, OpenAI’s Realtime API natively processes audio in and audio out.

**In this guide, you'll learn to:**

* Choose the right realtime model for your use case
* Configure voice assistants with realtime capabilities
* Implement best practices for production deployments
* Optimize prompts specifically for realtime models

## Available models

The model picker offers three OpenAI realtime options:

| Dashboard option     | Model ID                       | Guidance                       |
| -------------------- | ------------------------------ | ------------------------------ |
| GPT Realtime Cluster | `gpt-realtime-2025-08-28`      | Existing assistants            |
| GPT Realtime Mini    | `gpt-realtime-mini-2025-12-15` | Cost-sensitive assistants      |
| GPT Realtime 2       | `gpt-realtime-2`               | Recommended for new assistants |

## Voice options

Realtime models support a specific set of OpenAI voices optimized for speech-to-speech:

#### Standard Voices

Available across all realtime models:

* `alloy` - Neutral and balanced
* `echo` - Warm and engaging
* `shimmer` - Energetic and expressive

#### Realtime-Exclusive Voices

Only available with realtime models:

* `marin` - Professional and clear
* `cedar` - Natural and conversational

> **Warning**
>
> The following voices are **NOT** supported by realtime models: ash, ballad, coral, fable, onyx, and nova.

## Configuration

### Configure an API Request tool

Use an [API Request tool](/tools/api-request) to fetch current weather directly from [WeatherAPI](https://www.weatherapi.com/docs/). You don't need a custom server or a `tool-calls` webhook handler.

Create a WeatherAPI account, get an API key, and replace `YOUR_WEATHERAPI_KEY` in the tool's `url` field below. For the TypeScript and Python examples, set `VAPI_API_KEY` to your Vapi private API key and run the code on your server.

> **Warning**
>
> WeatherAPI authenticates through a URL query parameter. Do not expose the configured URL or your WeatherAPI key in public repositories or browser code. Redact the WeatherAPI key from request logs.

The tool's `body` schema defines the `location` argument the model supplies. For this `GET` request, Vapi inserts that argument into the URL and sends no HTTP request body. The `url_encode` filter encodes spaces and other special characters in the city name.

**`Assistant configuration`**

```json title="Assistant configuration"
{
  "model": {
    "provider": "openai",
    "model": "gpt-realtime-2",
    "messages": [
      {
        "role": "system",
        "content": "You are a concise, friendly weather assistant. If the caller has not provided a location, ask for one. If the city is ambiguous, ask for the missing region or country before using getWeather. Call getWeather for each new current-weather request, including a request for another city. Pass the complete location, preserving any region/state and country the caller supplied. Use only the latest successful result for the requested location and report the returned location with the weather. If the returned city, region, or country conflicts with the request, clarify before reporting weather. Differences in spelling or formatting alone are not a location mismatch. If the lookup fails or current-weather data is missing, explain that current weather is unavailable. Do not invent weather or reuse an earlier result after a failed lookup."
      }
    ],
    "temperature": 0.7,
    "maxTokens": 250,
    "tools": [
      {
        "type": "apiRequest",
        "name": "getWeather",
        "description": "Get current weather for the caller's complete requested location. Call getWeather for every request for current weather, and use the returned location to confirm that the result matches the request.",
        "method": "GET",
        "url": "https://api.weatherapi.com/v1/current.json?key=YOUR_WEATHERAPI_KEY&q={{location|url_encode}}",
        "timeoutSeconds": 10,
        "body": {
          "type": "object",
          "properties": {
            "location": {
              "type": "string",
              "description": "The complete location requested by the caller, preserving the city and any supplied region/state and country; for example, Springfield, Illinois, USA."
            }
          },
          "required": ["location"]
        }
      }
    ]
  },
  "voice": {
    "provider": "openai",
    "voiceId": "alloy"
  }
}
```

**`TypeScript SDK`**

```typescript title="TypeScript SDK"
import { VapiClient } from "@vapi-ai/server-sdk";

const apiKey = process.env.VAPI_API_KEY;
if (!apiKey) throw new Error("Set VAPI_API_KEY to your Vapi private API key");
const vapi = new VapiClient({ token: apiKey });

const assistant = await vapi.assistants.create({
  model: {
    provider: "openai",
    model: "gpt-realtime-2",
    messages: [{
      role: "system",
      content: "You are a concise, friendly weather assistant. If the caller has not provided a location, ask for one. If the city is ambiguous, ask for the missing region or country before using getWeather. Call getWeather for each new current-weather request, including a request for another city. Pass the complete location, preserving any region/state and country the caller supplied. Use only the latest successful result for the requested location and report the returned location with the weather. If the returned city, region, or country conflicts with the request, clarify before reporting weather. Differences in spelling or formatting alone are not a location mismatch. If the lookup fails or current-weather data is missing, explain that current weather is unavailable. Do not invent weather or reuse an earlier result after a failed lookup."
    }],
    temperature: 0.7,
    maxTokens: 250,
    tools: [{
      type: "apiRequest",
      name: "getWeather",
      description: "Get current weather for the caller's complete requested location. Call getWeather for every request for current weather, and use the returned location to confirm that the result matches the request.",
      method: "GET",
      url: "https://api.weatherapi.com/v1/current.json?key=YOUR_WEATHERAPI_KEY&q={{location|url_encode}}",
      timeoutSeconds: 10,
      body: {
        type: "object",
        properties: {
          location: {
            type: "string",
            description: "The complete location requested by the caller, preserving the city and any supplied region/state and country; for example, Springfield, Illinois, USA."
          }
        },
        required: ["location"]
      }
    }]
  },
  voice: {
    provider: "openai",
    voiceId: "alloy"
  }
});
```

**`Python SDK`**

```python title="Python SDK"
import os

from vapi import Vapi

vapi = Vapi(token=os.getenv("VAPI_API_KEY"))

assistant = vapi.assistants.create(
    model={
        "provider": "openai",
        "model": "gpt-realtime-2",
        "messages": [{
            "role": "system",
            "content": "You are a concise, friendly weather assistant. If the caller has not provided a location, ask for one. If the city is ambiguous, ask for the missing region or country before using getWeather. Call getWeather for each new current-weather request, including a request for another city. Pass the complete location, preserving any region/state and country the caller supplied. Use only the latest successful result for the requested location and report the returned location with the weather. If the returned city, region, or country conflicts with the request, clarify before reporting weather. Differences in spelling or formatting alone are not a location mismatch. If the lookup fails or current-weather data is missing, explain that current weather is unavailable. Do not invent weather or reuse an earlier result after a failed lookup."
        }],
        "temperature": 0.7,
        "maxTokens": 250,
        "tools": [{
            "type": "apiRequest",
            "name": "getWeather",
            "description": "Get current weather for the caller's complete requested location. Call getWeather for every request for current weather, and use the returned location to confirm that the result matches the request.",
            "method": "GET",
            "url": "https://api.weatherapi.com/v1/current.json?key=YOUR_WEATHERAPI_KEY&q={{location|url_encode}}",
            "timeoutSeconds": 10,
            "body": {
                "type": "object",
                "properties": {
                    "location": {
                        "type": "string",
                        "description": "The complete location requested by the caller, preserving the city and any supplied region/state and country; for example, Springfield, Illinois, USA."
                    }
                },
                "required": ["location"]
            }
        }]
    },
    voice={
        "provider": "openai",
        "voiceId": "alloy"
    }
)
```

#### Test the weather tool

After you create the assistant, test these cases:

* Ask for the current weather in a city and include its region or country. Confirm that `getWeather` receives the complete location and the spoken answer matches the returned location and weather.
* Ask about another city during the same call. Confirm that `getWeather` runs again and the answer uses the new result.
* Ask about an ambiguous city. Confirm that the assistant requests the missing region or country before calling `getWeather`.
* Trigger a failed lookup after a successful one. Confirm that the assistant explains the failure without guessing or reusing the earlier weather.

### Using realtime-exclusive voices

To use the enhanced voices only available with realtime models:

```json
{
  "voice": {
    "provider": "openai",
    "voiceId": "marin"  // or "cedar"
  }
}
```

### Handling instructions

> **Info**
>
> Unlike traditional OpenAI models, realtime models receive instructions through the session configuration. Vapi automatically converts your system messages to session instructions during WebSocket initialization.

The system message in your model configuration is automatically optimized for realtime processing:

1. System messages are converted to session instructions
2. Instructions are sent during WebSocket session initialization
3. The instructions field supports the same prompting strategies as system messages

## Prompting best practices

> **Note**
>
> Realtime models benefit from different prompting techniques than text-based models. These guidelines are based on [OpenAI's official prompting guide](https://cookbook.openai.com/examples/realtime_prompting_guide).

### General tips

* **Iterate relentlessly**: Small wording changes can significantly impact behavior
* **Use bullet points over paragraphs**: Clear, short bullets outperform long text blocks
* **Guide with examples**: The model closely follows sample phrases you provide
* **Be precise**: Ambiguity or conflicting instructions degrade performance
* **Control language**: Pin output to a target language to prevent unwanted switching
* **Reduce repetition**: Add variety rules to avoid robotic phrasing
* **Capitalize for emphasis**: Use CAPS for key rules to make them stand out

### Prompt structure

Organize your prompts with clear sections for better model comprehension:

```text
# Role & Objective
You are a customer service agent for Acme Corp. Your goal is to resolve issues quickly.

# Personality & Tone  
- Friendly, professional, and empathetic
- Speak naturally at a moderate pace
- Keep responses to 2-3 sentences

# Instructions
- Greet callers warmly
- Ask clarifying questions before offering solutions
- Always confirm understanding before proceeding

# Tools
Use the available tools to look up account information and process requests.

# Safety
If a caller becomes aggressive or requests something outside your scope, 
politely offer to transfer them to a specialist.
```

### Realtime-specific techniques

#### Speaking Speed

Control the model's speaking pace with explicit instructions:

```text
## Pacing
- Deliver responses at a natural, conversational speed
- Do not rush through information
- Pause briefly between key points
```

#### Personality

Realtime models excel at maintaining consistent personality:

```text
## Personality
- Warm and approachable like a trusted advisor
- Professional but not robotic
- Show genuine interest in helping
```

#### Conversation Flow

Guide natural conversation progression:

```text
## Conversation Flow
1. Greeting: Welcome caller and ask how you can help
2. Discovery: Understand their specific needs
3. Solution: Offer the best available option
4. Confirmation: Ensure they're satisfied before ending
```

## Migration guide

Transitioning from standard STT/TTS to realtime models:

#### Update your model configuration

Change your model to one of the realtime options:

```json
{
  "model": {
    "provider": "openai",
    "model": "gpt-realtime-2"
  }
}
```

#### Verify voice compatibility

Ensure your selected voice is supported (alloy, echo, shimmer, marin, or cedar)

#### Remove transcriber configuration

Realtime models handle speech-to-speech natively, so transcriber settings are not needed

#### Test function calling

Your existing function configurations work unchanged with realtime models

#### Optimize your prompts

Apply realtime-specific prompting techniques for best results

## Best practices

### Performance optimization

* **Temperature settings**: Use 0.5-0.7 for consistent yet natural responses
* **Max tokens**: Set appropriate limits (200-300) for conversational responses
* **Voice selection**: Test different voices to match your brand personality
* **Function design**: Keep function schemas simple for faster execution

### Error handling

Handle edge cases gracefully:

```json
{
  "messages": [{
    "role": "system", 
    "content": "If you don't understand the user, politely ask them to repeat. Never make assumptions about unclear requests."
  }]
}
```

## Current limitations

> **Warning**
>
> Be aware of these limitations when implementing realtime models:

* **Knowledge Bases** are not currently supported with the Realtime API
* **Endpointing and Interruption** models are managed by Vapi's orchestration layer
* **Custom voice cloning** is not available for realtime models
* **Some OpenAI voices** (ash, ballad, coral, fable, onyx, nova) are incompatible
* **Transcripts** may have slight differences from traditional STT output

## Additional resources

* [OpenAI Realtime Documentation](https://platform.openai.com/docs/guides/realtime)
* [Realtime Prompting Guide](https://platform.openai.com/docs/guides/realtime-models-prompting)
* [Prompting Cookbook](https://cookbook.openai.com/examples/realtime_prompting_guide)
* [Vapi Discord Community](https://discord.gg/v5Ee6FhAZt)

## Next steps

Now that you understand OpenAI Realtime models:

* **[Phone Calling Guide](/phone-calling):** Set up inbound and outbound calling
* **[Assistant Hooks](/assistants/assistant-hooks):** Add custom logic to your conversations
* **[Voice providers](/providers/voice/overview):** Explore other voice options