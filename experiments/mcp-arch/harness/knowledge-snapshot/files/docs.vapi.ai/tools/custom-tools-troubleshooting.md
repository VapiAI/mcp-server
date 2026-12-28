> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# Troubleshoot tools

> Troubleshoot Function tool integrations in Vapi, including trigger failures, response errors, token truncation, multiple tool responses, and async behavior.

## Overview

Troubleshoot and fix common issues with Function tool integrations in your Vapi assistants.

**In this guide, you'll learn to:**

* Diagnose why tools aren't triggering
* Fix response format errors
* Resolve parameter and token issues
* Handle multiple tool scenarios

## Quick diagnosis

Start with the most common issue for your symptoms:

#### [Tool won't trigger](#tool-wont-trigger)

**Symptoms:** Assistant doesn't call your tool Check prompting and schema
setup

#### [No result returned](#no-result-returned-error)

**Symptoms:** Logs show "no result returned" Fix response format issues

#### [Response ignored](#response-ignored)

**Symptoms:** Tool returns data but assistant ignores it Resolve parsing and
format problems

#### [Parameters cut off](#token-truncation)

**Symptoms:** Tool parameters or responses are truncated.

## Tool won't trigger

Your assistant doesn't call the tool even when it should.

### Check your assistant prompting

`txt title="❌ Too vague" Handle weather requests ` `txt title="✅
  Specific and clear" When user asks for weather, use weather_tool with city
  parameter `

> **Warning**
>
> Use the exact tool name in your assistant instructions. If your tool is named
> `get_weather`, reference `get_weather` in prompts, not `weather_tool`.

### Verify required parameters

Check that your tool schema includes all required parameters:

**`Tool schema`**

```json title="Tool schema"
{
  "name": "get_weather",
  "parameters": {
    "type": "object",
    "properties": {
      "city": {
        "type": "string",
        "description": "City name for weather lookup"
      }
    },
    "required": ["city"] // Must be array of required parameter names
  }
}
```

### Enable schema validation

Add `strict: true` to catch validation errors early:

**`Tool configuration`**

```json title="Tool configuration" {9}
{
  "type": "function",
  "function": {
    "name": "get_weather",
    "description": "Get current weather for a city",
    "parameters": {
      // ... your parameters
    },
    "strict": true
  }
}
```

> **Tip**
>
> Check your call logs for "Schema validation errors" to identify parameter
> issues.

## No result returned error

Logs show "ok, no result returned" or similar messages.

### Use the correct response format

Your webhook **must** return this exact JSON structure:

**`✅ Success response`**

```json title="✅ Success response"
{
  "results": [
    {
      "toolCallId": "call_123",
      "result": "Your response as single-line string"
    }
  ]
}
```

**`✅ Error response`**

```json title="✅ Error response"
{
  "results": [
    {
      "toolCallId": "call_123", 
      "error": "Error message as single-line string"
    }
  ]
}
```

### Common format mistakes

#### Wrong HTTP status code

**Always return HTTP 200**, even for errors. Any other status code is ignored completely.

```json
// Return this with HTTP 200
{
  "results": [
    {
      "toolCallId": "call_123",
      "error": "Something went wrong"
    }
  ]
}
```

#### Line breaks in response

Use single-line strings only. Line breaks cause parsing errors.

**`❌ Has line breaks`**

```json title="❌ Has line breaks"
{
  "result": "Line 1\nLine 2\nLine 3"
}
```

**`✅ Single line`**

```json title="✅ Single line"
{
  "result": "Line 1, Line 2, Line 3"
}
```

#### Missing results array

The response must have the `results` array structure. Individual result objects won't work.

#### Tool call ID mismatch

The `toolCallId` in your response must exactly match the ID from the request.

#### Wrong result data type

Both `result` and `error` fields must be strings, not objects or arrays.

## Response ignored

Tool returns data but the assistant doesn't use it in conversation.

### Fix line breaks and formatting

**`❌ Line breaks cause parsing errors`**

```json title="❌ Line breaks cause parsing errors"
{
  "results": [
    {
      "toolCallId": "call_123",
      "result": "Temperature: 72°F\nCondition: Sunny\nHumidity: 45%"
    }
  ]
}
```

**`✅ Single-line string works`**

```json title="✅ Single-line string works"
{
  "results": [
    {
      "toolCallId": "call_123", 
      "result": "Temperature: 72°F, Condition: Sunny, Humidity: 45%"
    }
  ]
}
```

### Verify HTTP status and JSON structure

#### Check HTTP status

Ensure your webhook returns HTTP 200. Any other status code causes the
response to be ignored.

#### Validate JSON format

Use a JSON validator to ensure your response structure is valid.

#### Match tool call IDs

For multiple tool calls, return a result for every call in the `results`
array. Match each result to its call with `toolCallId`. Results can appear
in any order.

## Token truncation

Tool parameters or responses are getting cut off.

### Increase the model token limit

Tool call arguments are generated by the model, so they draw on the same
per-turn token budget as speech. Raise [`maxTokens` on the assistant's `model`](/api-reference/assistants/create#request.body.model),
not on the tool. It accepts a value from `50` to `10000`. When unset, the model
applies its own default (currently `250`).

> **Warning**
>
> `maxTokens` is a model property, not a tool property. Setting it inside
> `tools[].function` is rejected with `400 Bad Request` and the message
> `assistant.model.each value in tools.function.property maxTokens should not exist`.

> **Note**
>
> Look for "Token truncation warnings" in your call logs to identify when this
> occurs.

## Multiple tools scenarios

Some tools in parallel calls fail or return wrong results.

### Handle multiple tool responses

Return a result for every tool call in the `results` array. Match each result
to its call with `toolCallId`. Results can appear in any order.

**`Multiple tool response`**

```json title="Multiple tool response"
{
  "results": [
    {
      "toolCallId": "call_1",
      "result": "First tool success"
    },
    {
      "toolCallId": "call_2",
      "error": "Second tool failed"
    },
    {
      "toolCallId": "call_3",
      "result": "Third tool success"
    }
  ]
}
```

> **Warning**
>
> Use HTTP 200 for the entire response, even if some individual tools error.
> Handle errors within the `results` array using the `error` field.

## Async vs sync behavior

Tool behavior doesn't match your expectations.

#### Sync tools (recommended)

**Configuration:** `"async": false` (default)

**Behavior:**

* Wait for webhook response before resolving
* Tool call resolution depends on your response
* Use for immediate operations

```json
{
  "name": "sync_tool",
  "async": false,  // or omit (default)
  // ... other config
}
```

#### Async tools

**Configuration:** `"async": true`

**Behavior:**

* Tool call marked as resolved immediately
* Don't wait for actual processing
* Use for long-running operations

```json
{
  "name": "async_tool", 
  "async": true,
  // ... other config
}
```

> **Tip**
>
> Most tools should use sync behavior unless you specifically need async
> processing for long-running operations.

For an async Function tool, Vapi returns an immediate `Success.` result to the assistant and does not use the webhook's eventual response as the tool result. Inspect the later webhook response in [Webhooks](/observability/logs/webhook-logs) under Logs and check your server logs for the completed action. See [Call logs](/observability/logs/call-logs#inspect-tool-calls) for the Function and API Request log locations.

## Reference: Required formats

### Response format template

**`Success response`**

```json title="Success response"
{
  "results": [
    {
      "toolCallId": "call_123",
      "result": "Single-line string response"
    }
  ]
}
```

**`Error response`**

```json title="Error response"
{
  "results": [
    {
      "toolCallId": "call_123",
      "error": "Single-line error message"  
    }
  ]
}
```

### Tool schema template

**`Complete tool configuration`**

```json title="Complete tool configuration"
{
  "type": "function",
  "async": false,
  "function": {
    "name": "tool_name",
    "description": "Clear description of what the tool does",
    "parameters": {
      "type": "object",
      "properties": {
        "param1": {
          "type": "string",
          "description": "Parameter description"
        }
      },
      "required": ["param1"]
    },
    "strict": true
  },
  "server": {
    "url": "https://your-server.com/webhook"
  }
}
```

`name`, `description`, `parameters` and `strict` belong inside `function`.
`type`, `async` and `server` sit on the tool itself.

### Critical response rules

> **Check**
>
> **Always return HTTP 200** - Even for errors

> **Check**
>
> **Use single-line strings** - No `\n` line breaks

> **Check**
>
> **Match tool call IDs exactly** - From request to response

> **Check**
>
> **Include results array** - Required structure

> **Check**
>
> **String types only** - For result/error values

## Debugging with call logs

Look for these key error messages in your call logs:

| Error Message               | What It Means               | How to Fix                 |
| --------------------------- | --------------------------- | -------------------------- |
| "ok, no result returned"    | Wrong response format       | Use correct JSON structure |
| "Tool call ID mismatches"   | toolCallId doesn't match    | Ensure exact ID match      |
| "HTTP errors"               | Webhook not returning 200   | Return HTTP 200 always     |
| "Schema validation errors"  | Missing required parameters | Check required array       |
| "Token truncation warnings" | Need more tokens            | Increase `model.maxTokens` |
| "Response parsing errors"   | Malformed JSON/line breaks  | Fix JSON format            |