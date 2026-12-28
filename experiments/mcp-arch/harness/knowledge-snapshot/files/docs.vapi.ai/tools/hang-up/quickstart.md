> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# Hang Up tool quickstart

> Build an assistant for the Vapi hardware store that answers a caller's question, confirms they have nothing else to ask, says goodbye, and ends the call with the Hang Up tool.

Use this quickstart to create and test an assistant that ends a call with the Hang Up tool.

## What you'll build

An assistant for the Vapi hardware store that answers a caller's question about opening hours. When the caller has nothing else to ask, the assistant calls the Hang Up tool, says goodbye, and ends the call.

## Prerequisites

* A [Vapi account](https://dashboard.vapi.ai)
* A Vapi API key for the cURL steps

## 1. Create the Hang Up tool

#### Dashboard

#### Create the tool

Open the [Dashboard](https://dashboard.vapi.ai), select **Tools**, select **Create Tool**, then choose **Hang Up**.

#### Configure the tool

Under **Tool Settings**, enter the following values:

| Field           | Value                                                                              |
| --------------- | ---------------------------------------------------------------------------------- |
| **Tool Name**   | `endCall`                                                                          |
| **Description** | `Ends the call. Use only after the caller confirms they have nothing else to ask.` |

Replace the default name, `end_call_tool`, with `endCall`. The system prompt refers to the tool by this name.

![Vapi Dashboard Tool Settings with Tool Name endCall and a description](/_fern-files/_img/f839c97acfedc71b9bcb9f448b7d1e36d46c54954f19408f4640a8844e176e52.webp)

#### Add the goodbye

Expand **Messages**. Under **Request Start**, set **Message Option** to **Custom** and enter `Thanks for calling. Goodbye.`

![Vapi Dashboard Messages section with a Request Start message set to Custom: Thanks for calling. Goodbye.](/_fern-files/_img/ccc668b41b587d219a9470ee9535663ddbe4650e4e131dfddd2930130504d01c.webp)

#### Publish the tool

Select **Publish**, review the changes, select **Next**, then select **Publish**.

#### cURL

#### Set your API key

```bash
export VAPI_API_KEY="YOUR_VAPI_API_KEY"
```

#### Create the tool

Create the tool with a `POST` request. For every field the tool accepts, see [Create Tool](/api-reference/tools/create#request.body.endCall) in the API reference.

```bash
curl --request POST \
  --url https://api.vapi.ai/tool \
  --header "Authorization: Bearer $VAPI_API_KEY" \
  --header "Content-Type: application/json" \
  --data '{
    "type": "endCall",
    "description": "Ends the call. Use only after the caller confirms they have nothing else to ask.",
    "messages": [
      {
        "type": "request-start",
        "content": "Thanks for calling. Goodbye."
      }
    ]
  }'
```

Copy the `id` from the response. You will use it as `YOUR_TOOL_ID` when you create the assistant.

## 2. Create the assistant

Use this system prompt in either method:

**`System prompt`**

```txt title="System prompt" wordWrap
You are a friendly assistant for the Vapi hardware store.

Store hours:
- Monday to Friday: 8 AM to 6 PM
- Saturday: 9 AM to 5 PM
- Sunday: closed

Answer the caller's questions about store hours. If they ask about anything else, say you can only help with store hours.

After you answer, ask whether they need anything else. If they say no, call the endCall tool. Do not say goodbye yourself; the tool says it.

Do not end the call when the caller asks a follow-up question, asks you to wait, or asks you to repeat something.
```

#### Dashboard

#### Create a blank assistant

Select **Assistants**, then select **Create Assistant**.

#### Configure the assistant

Set **Name** to `Vapi Hardware Store` and **First Message** to:

**`First message`**

```txt title="First message" wordWrap
Thanks for calling the Vapi hardware store. How can I help you?
```

Replace **System Prompt** with the prompt above.

#### Attach the tool

Open the **Tools** tab, select **Add tool**, then choose `endCall`.

![Vapi Dashboard assistant Tools tab listing the endCall tool](/_fern-files/_img/db993fb81b730b4deaf398c2a991d6686190e911afae0e43059be15f81b78271.webp)

#### Publish the assistant

Select **Publish**, review the changes, then select **Quick Publish**.

#### cURL

#### Save the assistant configuration

Replace `YOUR_TOOL_ID` with the tool ID returned in the previous section, then save the following as `hardware-store-assistant.json`:

**`hardware-store-assistant.json`**

```json title="hardware-store-assistant.json" wordWrap
{
  "name": "Vapi Hardware Store",
  "firstMessage": "Thanks for calling the Vapi hardware store. How can I help you?",
  "model": {
    "provider": "openai",
    "model": "gpt-4o-mini",
    "toolIds": ["YOUR_TOOL_ID"],
    "messages": [
      {
        "role": "system",
        "content": "You are a friendly assistant for the Vapi hardware store.\n\nStore hours:\n- Monday to Friday: 8 AM to 6 PM\n- Saturday: 9 AM to 5 PM\n- Sunday: closed\n\nAnswer the caller's questions about store hours. If they ask about anything else, say you can only help with store hours.\n\nAfter you answer, ask whether they need anything else. If they say no, call the endCall tool. Do not say goodbye yourself; the tool says it.\n\nDo not end the call when the caller asks a follow-up question, asks you to wait, or asks you to repeat something."
      }
    ]
  }
}
```

#### Create the assistant

Create the assistant with a `POST` request that sends the file. For every field, see [Create Assistant](/api-reference/assistants/create) in the API reference. The tool's ID goes in [`model.toolIds`](/api-reference/assistants/create#request.body.model):

```bash
curl --fail-with-body https://api.vapi.ai/assistant \
  --header "Authorization: Bearer $VAPI_API_KEY" \
  --header "Content-Type: application/json" \
  --data-binary @hardware-store-assistant.json
```

## 3. Talk to the assistant

In the Dashboard, open the `Vapi Hardware Store` assistant and select **Talk**.

1. Ask when the store opens on Saturday.
2. When the assistant asks whether you need anything else, ask whether it is open on Sunday.
3. When it asks again, say no.

The assistant should answer both questions and stay on the call after your follow-up. After you say no, it should say "Thanks for calling. Goodbye." and end the call.

## 4. Check how the call ended

Select **Logs**, then open the call. See [Call logs](/observability/logs/call-logs). The ended reason should be `assistant-ended-call`. Through the API, check [`endedReason`](/api-reference/calls/get#response.body.endedReason) on the call.

## Next steps

#### [Configure the Hang Up tool](/tools/hang-up/configuration)

Set goodbye variants, add a rejection plan, and troubleshoot unexpected endings.

#### [End call phrases](/documentation/assistants/conversation-behavior/end-call-phrases)

End calls when the assistant says a configured phrase.