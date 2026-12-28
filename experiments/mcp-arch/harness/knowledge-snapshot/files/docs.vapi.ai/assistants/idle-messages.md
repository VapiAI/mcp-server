> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# Idle messages

> Keep users engaged during Vapi call pauses with idle messages that trigger on customer silence, using fixed text or model-generated prompts via assistant hooks.

## Overview

Idle messages automatically prompt users during periods of inactivity to maintain engagement and reduce call abandonment. They are set up using [Assistant Hooks](/assistants/assistant-hooks) to trigger on customer silence timeout, and can be configured to say exact messages or use a model-generated message based on the conversation history.

**Idle messages help you:**

* Re-engage users who become distracted or experience audio delays
* Reduce call abandonment rates during silent periods
* Provide proactive assistance when users hesitate or need guidance

> **Tip**
>
> Idle messages are automatically disabled during tool calls and warm transfers
> to avoid interrupting system processes.

## Configure via Dashboard

#### Select an assistant

Open the [Dashboard](https://dashboard.vapi.ai/assistants). Select **Assistants**, then select the assistant you want to configure.

#### Find the idle message settings

Open the **Advanced** tab and expand **Messaging**. Find **Idle Messages**, **Max Idle Messages**, and **Idle Timeout**.

#### Choose idle messages

Under **Idle Messages**, select **Select idle messages**, then choose one or more preset messages.

#### Configure idle timing

Set **Max Idle Messages**, then set **Idle Timeout**.

#### Publish the assistant

Select **Publish**, review the changes, then select **Next**. Review the version and traffic settings, then select **Publish**.

> **Note**
>
> The Dashboard provides preset idle messages. To use custom exact messages or
> model-generated messages, configure [Assistant Hooks](/assistants/assistant-hooks).

![Idle Messages preset selector in assistant Messaging settings](/_fern-files/_img/ed01fd7ff4a2199d5a2f446fc40384e7309e1dcd42386e512a7763b1da2793cd.webp)![Max Idle Messages and Idle Timeout controls](/_fern-files/_img/3d091bce95c7bfad6044286edd054c13a4900a38948fbd57e60a77ffbb8da48f.webp)

## How idle messages work

When a user stops speaking, Vapi starts a timer. Based on the configured timeout periods in `customer.speech.timeout` hooks, the assistant will trigger the action, which can be configured to say messages to the user.

#### Detection

Timer starts when user stops speaking

#### Activation

Fetches a message to say to the user

#### Reset

Counter resets when user responds (optional)

## Configuration

Configure idle messages using [Assistant Hooks](/assistants/assistant-hooks). Use the `customer.speech.timeout` hook to send a message when the user is silent for a specified period:

**`TypeScript (Server SDK)`**

```typescript title="TypeScript (Server SDK)"
import { VapiClient } from "@vapi-ai/server-sdk";

const client = new VapiClient({ token: process.env.VAPI_API_KEY });

await client.assistants.create({
  name: "Support Assistant",
  hooks: [
    {
      on: "customer.speech.timeout",
      options: {
        timeoutSeconds: 10,
        triggerMaxCount: 3,
        triggerResetMode: "onUserSpeech"
      },
      do: [
        {
          type: "say",
          exact: [
            "Are you still there?",
            "Can I help you with anything else?",
            "I'm here whenever you're ready to continue."
          ]
        }
      ],
      name: "idle_message_check"
    }
  ]
});
```

**`Python (Server SDK)`**

```python title="Python (Server SDK)"
from vapi import Vapi
import os

client = Vapi(token=os.getenv("VAPI_API_KEY"))

assistant = client.assistants.create(
    name="Support Assistant",
    hooks=[
        {
            "on": "customer.speech.timeout",
            "options": {
                "timeoutSeconds": 10,
                "triggerMaxCount": 3,
                "triggerResetMode": "onUserSpeech"
            },
            "do": [
                {
                    "type": "say",
                    "exact": [
                        "Are you still there?",
                        "Can I help you with anything else?",
                        "I'm here whenever you're ready to continue."
                    ]
                }
            ],
            "name": "idle_message_check"
        }
    ]
)
```

**`cURL`**

```bash title="cURL"
curl -X POST "https://api.vapi.ai/assistant" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Support Assistant",
    "hooks": [{
      "on": "customer.speech.timeout",
      "options": {
        "timeoutSeconds": 10,
        "triggerMaxCount": 3,
        "triggerResetMode": "onUserSpeech"
      },
      "do": [{
        "type": "say",
        "exact": [
          "Are you still there?",
          "Can I help you with anything else?",
          "I am here whenever you are ready to continue."
        ]
      }],
      "name": "idle_message_check"
    }]
  }'
```

> **Note**
>
> Learn more about hook options and actions in **[Assistant hooks](/assistants/assistant-hooks)**.

## Configuration options

### Timeout and triggering

| Option             | Type   | Range                   | Default | Description                                             |
| ------------------ | ------ | ----------------------- | ------- | ------------------------------------------------------- |
| `timeoutSeconds`   | number | 1-1000 seconds          | 7.5     | How long to wait for customer speech before triggering  |
| `triggerMaxCount`  | number | 1-10                    | 3       | Maximum times the timeout hook triggers per call        |
| `triggerResetMode` | string | `never`\|`onUserSpeech` | `never` | Whether to reset the trigger count when the user speaks |

### Message action

| Field        | Type                | Description                                                                                   |
| ------------ | ------------------- | --------------------------------------------------------------------------------------------- |
| `say.exact`  | string or string\[] | Speak one of the provided messages verbatim                                                   |
| `say.prompt` | string              | Use a model-generated response based on the given prompt and context (e.g., `{{transcript}}`) |

### Advanced configuration

#### Basic setup (single timeout)

```json
{
  "hooks": [
    {
      "on": "customer.speech.timeout",
      "options": { "timeoutSeconds": 10 },
      "do": [{ "type": "say", "exact": "Are you still there?" }]
    }
  ]
}
```

#### With reset counter

```json
{
  "hooks": [
    {
      "on": "customer.speech.timeout",
      "options": {
        "timeoutSeconds": 15,
        "triggerMaxCount": 5,
        "triggerResetMode": "onUserSpeech"
      },
      "do": [{ "type": "say", "exact": "Hello, are you there?" }]
    }
  ]
}
```

#### End call after 30s of silence

```json
{
  "hooks": [
    {
      "on": "customer.speech.timeout",
      "options": {
        "timeoutSeconds": 10,
        "triggerMaxCount": 3,
        "triggerResetMode": "onUserSpeech"
      },
      "do": [{ "type": "say", "exact": "Are you still there? Please let me know how I can help you." }]
    },
    {
      "on": "customer.speech.timeout",
      "options": {
        "timeoutSeconds": 20,
        "triggerMaxCount": 3,
        "triggerResetMode": "onUserSpeech"
      },
      "do": [{ "type": "say", "prompt": "The user has not responded in 20s. Based on the above conversation in {{transcript}} ask the user if they need help or if not you will be ending the call" }]
    },
    {
      "on": "customer.speech.timeout",
      "options": {
        "timeoutSeconds": 30,
        "triggerMaxCount": 3,
        "triggerResetMode": "onUserSpeech"
      },
      "do": [
        { "type": "say", "exact": "I'll be ending the call now, please feel free to call back at any time." },
        { "type": "tool", "tool": { "type": "endCall" } }
      ]
    }
  ]
}
```

## Multilingual support

Handle multiple languages by creating language-specific assistants or dynamically configuring hook messages:

#### Language-specific assistants

```typescript
// English assistant
await client.assistants.create({
  name: "EN Support",
  hooks: [{
    on: "customer.speech.timeout",
    options: { timeoutSeconds: 10 },
    do: [{ type: "say", exact: [
      "Are you still there?",
      "Can I help you with anything else?"
    ] }]
  }]
});

// Spanish assistant
await client.assistants.create({
  name: "ES Support",
  hooks: [{
    on: "customer.speech.timeout",
    options: { timeoutSeconds: 10 },
    do: [{ type: "say", exact: [
      "¿Sigues ahí?",
      "¿Puedo ayudarte con algo más?"
    ] }]
  }]
});
```

#### Dynamic updates

```typescript
await client.assistants.create({
  name: "Multi Support",
  hooks: [{
    on: "customer.speech.timeout",
    options: { timeoutSeconds: 10 },
    do: [{ type: "say", prompt: "Based on the above conversation in {{transcript}} ask the user in the language of the conversation if they need help or if not you will be ending the call. If no conversation is provided, default to English." }]
  }]
});
```

## Best practices

### Message content guidelines

* **Keep messages concise** - Users may be distracted, so shorter is better
* **Use encouraging tone** - Avoid demanding or impatient language
* **Offer specific help** - Guide users toward productive next steps

> **Check**
>
> **Good examples:** - "Are you still there?" - "Is there anything specific you
> need help with?" - "I'm here whenever you're ready to continue."

> **Error**
>
> **Avoid:** - "Why aren't you responding?" - "Hello? Hello? Are you there?" -
> Long explanations or complex questions

### Timing recommendations

Choose timeout duration based on your use case:

#### Urgent calls

**5-10 seconds** For transactional or time-sensitive interactions

#### Support calls

**10-20 seconds** For general customer service and assistance

#### Complex topics

**20-30 seconds** For problem-solving or decision-making conversations

## Troubleshooting

### Messages not triggering

#### Verify configuration

Check that idle messages are properly configured in hooks:

```typescript
const assistant = await client.assistants.get(assistantId);
console.log('Hook config:', assistant.hooks);
```

#### Check message generation time

Account for message generation time (1-2 seconds) if using `say.prompt`:

#### Verify message limits

Ensure the maximum count hasn't been reached. If the maximum count is reached, you will see a log in the call logs that mentions hook not triggered because of max count.

```json
{
  "options": {
    "triggerMaxCount": 5,
    "triggerResetMode": "onUserSpeech"
  }
}
```

### Common issues and solutions

#### Messages trigger too frequently

**Solution:** Increase `timeoutSeconds` in the `customer.speech.timeout` hook's `options`. For more information about timeout options, see [Timeout and triggering](#timeout-and-triggering) and [`hooks` in the API reference](/api-reference/assistants/create#request.body.hooks).

```json
{
  "options": { "timeoutSeconds": 25 }
}
```

#### Max count reached too quickly

**Solution:** Increase `triggerMaxCount` and set `triggerResetMode` to `onUserSpeech` so the count resets when the user speaks. For more information about trigger limits, see [Timeout and triggering](#timeout-and-triggering) and [Assistant hooks](/assistants/assistant-hooks#example-handle-customer-speech-timeout).

```json
{
  "options": {
    "triggerMaxCount": 5,
    "triggerResetMode": "onUserSpeech"
  }
}
```

#### Messages interrupt processing

**Solution:** This shouldn't happen - all hooks are automatically disabled during tool calls and transfers. If it persists, contact support.

## Limitations

* **Generative variability**: Using `say.prompt` produces model-generated text that may vary; use `say.exact` for strict control
* **Trigger limits**: `triggerMaxCount` caps how many times the timeout hook fires per call (1-10)
* **Timeout range**: `timeoutSeconds` supports 1-1000 seconds (default \~7.5s); account for processing delays
* **Processing delays**: Allow 2-3 seconds of audio processing time when choosing timeout values

## Next steps

Now that you have idle messages configured:

* **[Background messages](/assistants/background-messages):** Add contextual information silently
* **[Assistant hooks](/assistants/assistant-hooks):** Handle call events and state changes
* **[Voice formatting plan](/assistants/voice-formatting-plan):** Control speech patterns and delivery