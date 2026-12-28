> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# Customer Join Timeout

> Set maximum time for users to join web calls before automatic termination

## Overview

**Customer Join Timeout** sets the maximum time users have to join a web call before it's automatically terminated. This parameter helps you optimize call success rates by accounting for real-world connection challenges.

**You'll learn to:**

* Configure timeout values for different user scenarios
* Monitor join success rates and failures
* Troubleshoot timeout-related call issues

> **Note**
>
> This setting applies only to **web calls**. Phone calls are not affected by
> this parameter.

## How it works

When a web call starts, users must complete several steps within the timeout window:

#### Network Connection

Establish connection to Vapi servers

#### Permissions

Grant browser microphone access

#### WebRTC Setup

Complete audio handshake process

**Default timeout:** 15 seconds\
**Available range:** 1-60 seconds

> **Warning**
>
> If users don't complete all steps within the timeout, the call ends with an
> `assistant-did-not-receive-customer-audio` error.

## Configuration

Configure `customerJoinTimeoutSeconds` through the Vapi API for both permanent and transient assistants.

#### Create Assistant

Set timeout when creating a new assistant:

**`TypeScript (Server SDK)`**

```typescript title="TypeScript (Server SDK)"
import { VapiClient } from "@vapi-ai/server-sdk";

const client = new VapiClient({ token: process.env.VAPI_API_KEY });

const assistant = await client.assistants.create({
  name: "Customer Support Assistant",
  model: {
    provider: "openai",
    model: "gpt-4.1-mini"
  },
  voice: {
    provider: "11labs",
    voiceId: "21m00Tcm4TlvDq8ikWAM"
  },
  customerJoinTimeoutSeconds: 30
});
```

**`Python (Server SDK)`**

```python title="Python (Server SDK)"
from vapi import Vapi

client = Vapi(token=os.getenv("VAPI_API_KEY"))

assistant = client.assistants.create(
  name="Customer Support Assistant",
  model={"provider": "openai", "model": "gpt-4.1-mini"},
  voice={"provider": "11labs", "voiceId": "21m00Tcm4TlvDq8ikWAM"},
  customer_join_timeout_seconds=30
)
```

**`cURL`**

```bash title="cURL"
curl -X POST "https://api.vapi.ai/assistant" \
     -H "Authorization: Bearer $VAPI_API_KEY" \
     -H "Content-Type: application/json" \
     -d '{
       "name": "Customer Support Assistant",
       "model": {"provider": "openai", "model": "gpt-4.1-mini"},
       "voice": {"provider": "11labs", "voiceId": "21m00Tcm4TlvDq8ikWAM"},
       "customerJoinTimeoutSeconds": 30
     }'
```

#### Update Existing

Modify timeout for an existing assistant:

**`TypeScript (Server SDK)`**

```typescript title="TypeScript (Server SDK)"
const updatedAssistant = await client.assistants.update("assistant-id", {
  customerJoinTimeoutSeconds: 45
});
```

**`Python (Server SDK)`**

```python title="Python (Server SDK)"
updated_assistant = client.assistants.update(
  "assistant-id",
  customer_join_timeout_seconds=45
)
```

**`cURL`**

```bash title="cURL"
curl -X PATCH "https://api.vapi.ai/assistant/assistant-id" \
     -H "Authorization: Bearer $VAPI_API_KEY" \
     -H "Content-Type: application/json" \
     -d '{"customerJoinTimeoutSeconds": 45}'
```

#### Transient Assistant

Use timeout with inline assistant configuration:

**`TypeScript (Server SDK)`**

```typescript title="TypeScript (Server SDK)"
const call = await client.calls.createWeb({
  assistant: {
    model: { provider: "openai", model: "gpt-4.1-mini" },
    voice: { provider: "vapi", voiceId: "Elliot" },
    customerJoinTimeoutSeconds: 60
  }
});
```

**`Python (Server SDK)`**

```python title="Python (Server SDK)"
call = client.calls.create_web(
  assistant={
    "model": {"provider": "openai", "model": "gpt-4.1-mini"},
    "voice": {"provider": "11labs", "voiceId": "cgSgspJ2msm6clMCkdW9"},
    "customer_join_timeout_seconds": 60
  }
)
```

**`cURL`**

```bash title="cURL"
curl -X POST "https://api.vapi.ai/call/web" \
     -H "Authorization: Bearer $VAPI_API_KEY" \
     -H "Content-Type: application/json" \
     -d '{
       "assistant": {
         "model": {"provider": "openai", "model": "gpt-4.1-mini"},
         "voice": {"provider": "11labs", "voiceId": "cgSgspJ2msm6clMCkdW9"},
         "customerJoinTimeoutSeconds": 60
       }
     }'
```

#### Assistant Overrides

Override timeout for specific calls:

**`TypeScript (Server SDK)`**

```typescript title="TypeScript (Server SDK)"
const call = await client.calls.createWeb({
  assistantId: "your-assistant-id",
  assistantOverrides: {
    customerJoinTimeoutSeconds: 60
  }
});
```

**`Python (Server SDK)`**

```python title="Python (Server SDK)"
call = client.calls.create_web(
  assistant_id="your-assistant-id",
  assistant_overrides={
    "customer_join_timeout_seconds": 60
  }
)
```

**`cURL`**

```bash title="cURL"
curl -X POST "https://api.vapi.ai/call/web" \
     -H "Authorization: Bearer $VAPI_API_KEY" \
     -H "Content-Type: application/json" \
     -d '{
       "assistantId": "your-assistant-id",
       "assistantOverrides": {
         "customerJoinTimeoutSeconds": 60
       }
     }'
```

## Optimization guidelines

### Recommended timeout values

Choose timeout values based on your user scenarios:

| User Type               | Recommended Timeout | Reason                              |
| ----------------------- | ------------------- | ----------------------------------- |
| **Corporate users**     | 45-60 seconds       | Security policies, proxy delays     |
| **Mobile users**        | 30-45 seconds       | Permission prompts, slower networks |
| **International users** | 30-60 seconds       | Higher latency connections          |
| **First-time users**    | 45-60 seconds       | Unfamiliar with interface           |
| **Returning users**     | 20-30 seconds       | Familiar with flow                  |

### Balancing considerations

#### Higher Timeouts

**Benefits:** - Improved join success rates - Better user experience - Fewer
support requests **Trade-offs:** - Resources tied up longer - Delayed error
detection

#### Lower Timeouts

**Benefits:** - Faster resource cleanup - Quick failure detection - Reduced
server load **Trade-offs:** - More failed joins - Frustrated users

## Monitoring and troubleshooting

### Key metrics to track

Monitor these call ended reasons to optimize your timeout settings:

#### assistant-did-not-receive-customer-audio

**Meaning:** Customer didn't complete join process within timeout

**Actions:**

* Increase `customerJoinTimeoutSeconds` value
* Analyze user feedback for connection issues
* Consider user base demographics

#### customer-did-not-give-microphone-permission

**Meaning:** Legacy reason replaced by above (for better clarity)

**Actions:**

* Review your browser permission prompts
* Add user guidance for microphone access
* Consider increasing timeout for permission flow

### Example scenario analysis

A user attempting to join needs:

* **5 seconds:** Network connection establishment
* **10 seconds:** Microphone permission prompt and user response
* **8 seconds:** WebRTC handshake completion
* **Total:** 23 seconds required

**With 15-second timeout:** Call fails\
**With 30+ second timeout:** Call succeeds

> **Tip**
>
> Start with 30-60 seconds and adjust based on your success rate analytics.

### Meeting has ended message

This message appears when a call ends naturally and is **informational only**—not an error.

## Best practices

#### Start conservatively

Begin with 30-60 second timeouts to establish baseline success rates.

#### Monitor analytics

Track join success rates and timeout-related call ended reasons in your
dashboard.

#### Test thoroughly

Validate timeout settings in staging environment before production deployment.

#### Segment users

Consider different timeout values for different user types or regions.

#### Provide user feedback

Show loading indicators and connection status during the join process.

## Next steps

Now that you understand customer join timeouts:

* **Monitor your metrics:** Check your [call analytics](/observability/boards-quickstart) for timeout-related failures
* **Control active calls:** Learn about [live call control](/calls/call-features)
* **Understand call failures:** Review [call ended reasons](/calls/call-ended-reason) for comprehensive troubleshooting