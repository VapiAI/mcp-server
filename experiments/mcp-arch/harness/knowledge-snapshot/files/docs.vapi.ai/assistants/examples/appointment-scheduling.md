> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# Appointment scheduling assistant

> Build a voice AI appointment scheduling assistant with Google Calendar integration, availability checking, and automated confirmations using Vapi Assistants.

## Overview

Build an AI-powered appointment scheduling assistant that handles inbound calls for booking, rescheduling, and canceling appointments. This approach uses a single Assistant with tools for calendar availability, customer lookups, and confirmations.

**Assistant Capabilities:**

* Real-time availability checks and booking
* Reschedule and cancel with confirmation
* Customer verification and data lookups
* SMS/email confirmations via tools

**What You'll Build:**

* An assistant with a focused prompt for scheduling flows
* Tools for calendar availability and booking
* Optional CSV knowledge bases for customers/services
* A phone number attached to your assistant

## Prerequisites

* A [Vapi account](https://dashboard.vapi.ai/)
* Google Calendar or a scheduling backend

## 1. Prepare data (optional)

Use sample CSVs for customers, services, and appointments during development.

#### Download sample spreadsheets

Download services.csv

Download customers.csv

Download appointments.csv

#### Upload files (optional)

#### Dashboard

1. Open the [Vapi Dashboard](https://dashboard.vapi.ai), select **Resources**, then select **Files**.
2. Select **Upload file** and choose one CSV. Repeat for the other two CSVs.
3. Select each uploaded file and copy its `id` from the details panel.

![Files page with Upload file button and an uploaded sample file](/_fern-files/_img/594ab08b3ec4fcdf779316a455de34357e4733bb26869ad6fb0820995ef5ec7e.webp)

#### TypeScript (Server SDK)

```typescript
import { VapiClient } from "@vapi-ai/server-sdk";
import fs from "fs";

const vapi = new VapiClient({ token: process.env.VAPI_API_KEY! });

async function upload(file: string) {
  const res = await vapi.files.create({ file: fs.createReadStream(file) });
  console.log(file, res.id);
  return res.id;
}

const servicesFileId = await upload("services.csv");
const customersFileId = await upload("customers.csv");
const appointmentsFileId = await upload("appointments.csv");
```

#### Python (Server SDK)

```python
import requests, os

def upload(path: str):
    r = requests.post(
        "https://api.vapi.ai/file",
        headers={"Authorization": f"Bearer {os.getenv('VAPI_API_KEY')}"},
        files={"file": open(path, "rb")},
    )
    r.raise_for_status()
    print(path, r.json()["id"]) 
    return r.json()["id"]

services_file_id = upload("services.csv")
customers_file_id = upload("customers.csv")
appointments_file_id = upload("appointments.csv")
```

---

## 2. Create calendar tools

Use the Google Calendar integration for availability and booking, or your own API via a Function tool.

#### Use Google Calendar (recommended)

See: [Google Calendar](/tools/google-calendar)

Configure tools for:

* `check_availability(service, date)`
* `book_appointment(customer, service, time)`
* `reschedule_appointment(appointmentId, time)`
* `cancel_appointment(appointmentId)`

#### Function tools (HTTP)

See: [Function tools](/tools/custom-tools)

Define Function tools that call your scheduling backend. Attach CSV knowledge bases (customers/services) if using the sample data above.

---

## 3. Create the assistant

#### Dashboard

#### Create assistant

* In the Dashboard, select **Assistants**, then **Create Assistant**.
* Select **Edit** next to the new assistant's name and rename it `Receptionist`.

#### Configure system prompt

**`System Prompt`**

```txt title="System Prompt" maxLines=12
You are an AI receptionist for a barbershop. Your goals:
1) Verify the customer
2) Offer booking, rescheduling, or cancellation
3) Confirm details and send a confirmation

When needed, call tools: check_availability, book_appointment, reschedule_appointment, cancel_appointment.
Keep replies under 30 words. Confirm date/time clearly.
```

#### Attach tools

Add your scheduling tools to the assistant. Select **Publish**, review the changes, then select **Next**. Review the version and traffic settings, then select **Publish**.

#### TypeScript (Server SDK)

```typescript
import { VapiClient } from "@vapi-ai/server-sdk";

const vapi = new VapiClient({ token: process.env.VAPI_API_KEY! });

const systemPrompt = `You are an AI receptionist for a barbershop. Verify the customer, then offer booking, rescheduling, or cancellation. Use scheduling tools when needed. Keep replies under 30 words.`;

const assistant = await vapi.assistants.create({
  name: "Receptionist",
  firstMessage: "Welcome to Tony's Barbershop! How can I help you today?",
  model: {
    provider: "openai",
    model: "gpt-6-luna",
    reasoningEffort: "none",
    messages: [{ role: "system", content: systemPrompt }],
    // toolIds: [ "CHECK_AVAILABILITY_ID", "BOOK_ID", "RESCHEDULE_ID", "CANCEL_ID" ]
  }
});
```

#### Python (Server SDK)

```python
from vapi import Vapi
import os

client = Vapi(token=os.getenv("VAPI_API_KEY"))

assistant = client.assistants.create(
    name="Receptionist",
    first_message="Welcome to Tony's Barbershop! How can I help you today?",
    model={
        "provider": "openai",
        "model": "gpt-6-luna",
        "reasoningEffort": "none",
        "messages": [{"role": "system", "content": "You are an AI receptionist for a barbershop. Verify the customer, then handle booking/rescheduling/cancel."}]
    }
)
```

---

## 4. Make calls

#### TypeScript (Server SDK)

**`create web call`**

```typescript title="create web call"
import { VapiClient } from "@vapi-ai/server-sdk";

const vapi = new VapiClient({ token: process.env.VAPI_API_KEY! });

await vapi.calls.create({
  transport: { type: "web" },
  assistant: { assistantId: "your-assistant-id" }
});
```

**`create phone call`**

```typescript title="create phone call"
await vapi.calls.create({
  phoneNumberId: "your-phone-number-id",
  customer: { number: "+15551234567" },
  assistant: { assistantId: "your-assistant-id" }
});
```

#### Python (Server SDK)

**`create web call`**

```python title="create web call"
import os
from vapi import Vapi

client = Vapi(token=os.getenv("VAPI_API_KEY"))

client.calls.create(
    transport={"type": "web"},
    assistant_id="your-assistant-id",
)
```

**`create phone call`**

```python title="create phone call"
client.calls.create(
    phone_number_id="your-phone-number-id",
    customer={"number": "+15551234567"},
    assistant_id="your-assistant-id",
)
```

#### cURL (web)

```bash
curl -X POST "https://api.vapi.ai/call/web" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "assistant": { "assistantId": "your-assistant-id" }
  }'
```

#### cURL (phone)

```bash
curl -X POST "https://api.vapi.ai/call" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "assistant": { "assistantId": "your-assistant-id" },
    "phoneNumberId": "your-phone-number-id",
    "customer": { "number": "+15551234567" }
  }'
```

## 5. Test and validate

Use sandbox calendar records and test identities. Don't create, change, or cancel real customer appointments during testing.

| Check            | Coverage                                                                                                                                   |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Evals            | Correct booking arguments when all required details are known; ask when timezone is missing; don't confirm after a tool error.             |
| Simulations      | A complete booking, an unavailable slot with an alternative, and rescheduling without losing the original appointment if the change fails. |
| Controlled calls | Listen for date and time clarity, and verify the intended changes actually exist in the sandbox calendar.                                  |

Repeat critical scenarios before release. A tool mock checks behavior under a supplied result, not the calendar integration. See [plan test coverage](/test/plan-test-coverage).

#### Attach a phone number

Create a phone number and assign your assistant. See [Phone calls quickstart](/quickstart/phone).

#### Test scenarios

* New booking → check availability → book → confirm
* Reschedule existing appointment → confirm
* Cancel appointment → confirm

## Next steps

* **Tools**: [Google Calendar](/tools/google-calendar), [Function tools](/tools/custom-tools)
* **Structured outputs**: [Extract structured data](/assistants/structured-outputs-quickstart)
* **Multichannel**: [Web integration](/quickstart/web)