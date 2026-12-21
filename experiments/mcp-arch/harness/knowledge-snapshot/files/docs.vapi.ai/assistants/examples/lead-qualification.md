> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# Lead qualification assistant

> Build a voice AI outbound sales assistant with BANT data capture, CRM integration, objection handling, and automated follow-ups using Vapi Assistants.

## Overview

Create an outbound sales assistant that calls prospects, qualifies them using BANT signals, and books meetings. The assistant uses tools to look up leads, score qualification, update CRM, and schedule on a calendar.

**Assistant Capabilities:**

* BANT data capture with structured outputs
* Objection handling and call outcome logging
* Calendar booking and follow-up creation
* CRM updates with next steps

**What You'll Build:**

* Focused sales prompt with clear call flow
* Tools for lead lookup, scoring, CRM update, and scheduling
* Optional CSV knowledge bases for demo leads/products

## Prerequisites

* A [Vapi account](https://dashboard.vapi.ai/)
* CRM or spreadsheet data; Google Calendar or scheduling backend

## 1. Prepare sample data (optional)

#### Download sample spreadsheets

Download leads.csv

Download products.csv

Download call_outcomes.csv

#### Upload files (optional)

#### Dashboard

1. Open the [Vapi Dashboard](https://dashboard.vapi.ai), select **Resources**, then select **Files**.
2. Select **Upload file** and choose `leads.csv`. Repeat for `products.csv` and `call_outcomes.csv`.
3. Select each uploaded file and copy its `id` from the details panel.

![Files page with Upload file button and an uploaded sample file](/_fern-files/_img/594ab08b3ec4fcdf779316a455de34357e4733bb26869ad6fb0820995ef5ec7e.webp)

#### TypeScript (Server SDK)

```typescript
import { VapiClient } from "@vapi-ai/server-sdk";
import fs from "fs";
const vapi = new VapiClient({ token: process.env.VAPI_API_KEY! });
async function upload(p: string) { return (await vapi.files.create({ file: fs.createReadStream(p) })).id; }
const leadsFileId = await upload("leads.csv");
const productsFileId = await upload("products.csv");
const outcomesFileId = await upload("call_outcomes.csv");
```

---

## 2. Create sales tools

Configure Function tools or your CRM API for:

* `lookup_lead(leadId)`
* `score_lead(budget, authority, need, timeline)`
* `update_crm(leadId, callOutcome, nextSteps)`
* `book_meeting(prospect, time)`

See [Function tools](/tools/custom-tools) and [Google Calendar](/tools/google-calendar).

---

## 3. Define the assistant

#### Dashboard

#### Create assistant

* Name: `Outbound SDR`
* First message: concise opener asking permission to talk

#### System prompt

**`System Prompt`**

```txt title="System Prompt" maxLines=12
You are an outbound SDR. Goals: get permission, qualify with BANT, schedule a meeting, and log the outcome. Keep answers ≤ 25 words and be respectful. Use tools when needed.
```

#### Structured outputs

Capture: `permission_status`, `bant_budget`, `bant_authority`, `bant_need`, `bant_timeline`, `meeting_time`, `call_outcome`.
See [Structured outputs](/assistants/structured-outputs).

#### TypeScript (Server SDK)

```typescript
import { VapiClient } from "@vapi-ai/server-sdk";
const vapi = new VapiClient({ token: process.env.VAPI_API_KEY! });
const systemPrompt = `Outbound SDR. Get permission, qualify with BANT, then book. Keep responses short. Use lookup_lead, score_lead, update_crm, book_meeting.`;
const assistant = await vapi.assistants.create({
  name: "Outbound SDR",
  firstMessage: "Hi, this is Alex from TechFlow. Is now a good time to chat for 2 minutes?",
  model: { provider: "openai", model: "gpt-6-luna", reasoningEffort: "none", messages: [{ role: "system", content: systemPrompt }] }
});
```

---

## 4. Make calls

#### TypeScript (Server SDK)

**`create web call`**

```typescript title="create web call"
import { VapiClient } from "@vapi-ai/server-sdk";
const vapi = new VapiClient({ token: process.env.VAPI_API_KEY! });
await vapi.calls.create({ transport: { type: "web" }, assistant: { assistantId: "your-assistant-id" } });
```

**`create phone call`**

```typescript title="create phone call"
await vapi.calls.create({ phoneNumberId: "your-phone-number-id", customer: { number: "+15551234567" }, assistant: { assistantId: "your-assistant-id" } });
```

#### Python (Server SDK)

**`create web call`**

```python title="create web call"
import os
from vapi import Vapi
client = Vapi(token=os.getenv("VAPI_API_KEY"))
client.calls.create(transport={"type": "web"}, assistant_id="your-assistant-id")
```

**`create phone call`**

```python title="create phone call"
client.calls.create(phone_number_id="your-phone-number-id", customer={"number": "+15551234567"}, assistant_id="your-assistant-id")
```

#### cURL (web)

```bash
curl -X POST "https://api.vapi.ai/call/web" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{ "assistant": { "assistantId": "your-assistant-id" } }'
```

#### cURL (phone)

```bash
curl -X POST "https://api.vapi.ai/call" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{ "assistant": { "assistantId": "your-assistant-id" }, "phoneNumberId": "your-phone-number-id", "customer": { "number": "+15551234567" } }'
```

## 5. Test outbound calls

Create a phone number or trigger an outbound call. See [Phone calls](/quickstart/phone).

## Next steps

* **CRM integration**: Connect your CRM via [Function tools](/tools/custom-tools)
* **Calendar**: [Google Calendar](/tools/google-calendar)
* **Escalation**: Use a [Squad](/squads) to hand off to a specialized closer