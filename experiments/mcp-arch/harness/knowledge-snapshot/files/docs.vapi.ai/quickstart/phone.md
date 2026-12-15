> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# Phone calls

> Make your first Vapi phone call in minutes, creating a voice agent in the Dashboard or programmatically and talking to it over the phone.

## Overview

Vapi makes it easy to build voice agents that can make and receive phone calls. In under 5 minutes, you'll create a voice assistant, give it a free phone number, and call it.

**In this quickstart, you'll learn to:**

* Create an assistant using the Dashboard or programmatically
* Set up a phone number
* Call your assistant on its new phone number
* Optionally, place an outbound call from an imported number

## Prerequisites

* [A Vapi account](https://dashboard.vapi.ai)
* For SDK usage: [Vapi API key](/security-and-privacy/api-keys) from the Dashboard

> **Tip**
>
> **Using the Vapi CLI?** You can create assistants, manage phone numbers, and make calls directly from your terminal:
>
> ```bash
> # Install the CLI
> curl -sSL https://vapi.ai/install.sh | bash
>
> # Login and create an assistant
> vapi login
> vapi assistant create
> ```
>
> [Learn more about the Vapi CLI →](/cli)

## Create your first voice assistant

> **Note**
>
> New assistants use the [Balanced preset](/assistants/model-intelligence/presets#balanced) for the transcriber, model, and voice. Templates use the preset that best fits the template.

#### Dashboard

#### Open Assistants

Open the [Dashboard](https://dashboard.vapi.ai) and select **Assistants**.

#### Create an assistant from a template

Select the down arrow next to **Create Assistant**, then choose **Customer Support**.

![Assistants panel in the Dashboard with the Create Assistant menu open, listing the Customer Support, Lead Qualification, Appointment Scheduler, and Info Collector templates](/_fern-files/_img/1af8042c76cefca598eacc800704ca79c5320ae82d85bdf19149be539ecaecc5.webp)

Each template includes a first message and a system prompt for a common use case. You can also choose **Lead Qualification** to qualify prospects for sales, **Appointment Scheduler** to book and manage appointments, or **Info Collector** to gather customer information.

#### Customize your assistant (optional)

The template works as is, so you can skip this step. To make it your own, update both the **First Message** and the **System Prompt** so the greeting matches what the assistant does. For tips on writing a system prompt, see the [prompting guide](/prompting-guide).

To edit the system prompt with AI, select **Generate** in the **System Prompt** section, describe the changes you want, then select **Submit edit**. Review the proposed edits, then select **Accept changes**.

![Edit prompt dialog with a text field for describing changes and Cancel and Submit edit buttons](/_fern-files/_img/8961038d8edc7400ec917d892372ac8e53cd7a052cd677862ddd2c898900385b.webp)

#### Publish the assistant

Select **Publish**, review the changes, then select **Next**. Review the version and traffic settings, then select **Publish**. Publishing creates a new [assistant version](/assistants/versioning/versioning-assistants). Until you publish, your changes are saved as a draft and don't affect calls.

#### Test the assistant

Select **Talk** to start a web call. When prompted, allow the Dashboard to use your microphone.

#### TypeScript (Server SDK)

#### Install the SDK

**`npm`**

```bash title="npm"
npm install @vapi-ai/server-sdk
```

**`yarn`**

```bash title="yarn"
yarn add @vapi-ai/server-sdk
```

**`pnpm`**

```bash title="pnpm"
pnpm add @vapi-ai/server-sdk
```

**`bun`**

```bash title="bun"
bun add @vapi-ai/server-sdk
```

#### Create the assistant

```typescript
import { VapiClient } from '@vapi-ai/server-sdk';

const vapi = new VapiClient({ token: process.env.VAPI_API_KEY! });

const assistant = await vapi.assistants.create({
  name: 'Customer Support Assistant',
  model: {
    provider: 'openai',
    model: 'gpt-6-luna',
    reasoningEffort: 'none',
    messages: [{ role: 'system', content: 'You are Alex, a customer service voice assistant for TechSolutions.' }]
  },
  voice: { provider: '11labs', voiceId: 'cgSgspJ2msm6clMCkdW9' },
  firstMessage: 'Hi there, this is Alex from TechSolutions customer support. How can I help you today?'
});

console.log(assistant.id);
```

#### Python (Server SDK)

#### Install the SDK

```bash
pip install vapi_server_sdk
```

#### Create the assistant

```python
import os
from vapi import Vapi

client = Vapi(token=os.getenv("VAPI_API_KEY"))

assistant = client.assistants.create(
    name="Customer Support Assistant",
    model={
        "provider": "openai",
        "model": "gpt-6-luna",
        "reasoningEffort": "none",
        "messages": [{"role": "system", "content": "You are Alex, a customer service voice assistant for TechSolutions."}],
    },
    voice={"provider": "11labs", "voiceId": "cgSgspJ2msm6clMCkdW9"},
    first_message="Hi there, this is Alex from TechSolutions customer support. How can I help you today?",
)

print(assistant.id)
```

#### cURL

#### Create the assistant

```bash
curl -X POST "https://api.vapi.ai/assistant" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Customer Support Assistant",
    "model": {
      "provider": "openai",
      "model": "gpt-6-luna",
      "reasoningEffort": "none",
      "messages": [{ "role": "system", "content": "You are Alex, a customer service voice assistant for TechSolutions." }]
    },
    "voice": { "provider": "11labs", "voiceId": "cgSgspJ2msm6clMCkdW9" },
    "firstMessage": "Hi there, this is Alex from TechSolutions customer support. How can I help you today?"
  }'
```

## Set up a phone number

Give your assistant a [free Vapi number](/free-telephony) so you can call it.

#### Dashboard

#### Open Phone Numbers

Open the [Dashboard](https://dashboard.vapi.ai) and select **Phone Numbers**.

#### Choose a phone number option

Select **Create Phone Number**, then choose **Free Vapi Number** or an option for importing a number from another provider.

![Create Phone Number dialog with Free Vapi Number selected and the Area code field](/_fern-files/_img/f1cda19272af317ae2484acbea46e512ec149534bb2ed6a7983f7ced12e5d5bb.webp)

#### Create a free Vapi number

If you chose **Free Vapi Number**, enter a three-digit US area code in **Area code**, then select **Create**.

Your first free Vapi number doesn't require a payment method. You may be asked to add one when you request more numbers. It can take a few minutes for the number to become active.

> **Note**
>
> With free Vapi numbers, only inbound calls are supported. To make outbound calls, import a number from [Twilio](/phone-numbers/import-twilio), [Telnyx](/telnyx), or [DIDWW](/phone-numbers/didww). See [Free Vapi numbers](/free-telephony) for details, and [Pricing and Success Packages](/billing/pricing-and-success-packages#whats-included) for how many numbers your package includes.

#### Configure inbound calls

Open the phone number. Under **Inbound Settings**, choose an **Assistant** or **Squad** to handle incoming calls, then select **Save**.

#### TypeScript (Server SDK)

#### Create a phone number (API)

```typescript
const res = await fetch('https://api.vapi.ai/phone-number', {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${process.env.VAPI_API_KEY}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    provider: 'vapi',
    assistantId: 'your-assistant-id',
    numberDesiredAreaCode: '415',
  }),
});
const phoneNumber = await res.json();
console.log(phoneNumber.id);
```

#### Python (Server SDK)

#### Create a phone number (API)

```python
import os, requests

res = requests.post(
    "https://api.vapi.ai/phone-number",
    headers={
        "Authorization": f"Bearer {os.getenv('VAPI_API_KEY')}",
        "Content-Type": "application/json",
    },
    json={
        "provider": "vapi",
        "assistantId": "your-assistant-id",
        "numberDesiredAreaCode": "415",
    },
    timeout=30,
)
phone_number = res.json()
print(phone_number["id"])
```

#### cURL

#### Create a phone number (API)

```bash
curl -X POST "https://api.vapi.ai/phone-number" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "provider": "vapi",
    "assistantId": "your-assistant-id",
    "numberDesiredAreaCode": "415"
  }'
```

## Call your assistant

Call the phone number you created from your own phone. Your assistant answers with its first message. A new number can take a few minutes to become active.

Have a short conversation to see how your assistant responds:

* Ask a question your assistant is built to handle.
* Interrupt it while it's speaking to check that it stops and listens.
* Ask something off-topic to see how it steers the conversation back.
* Say goodbye and hang up.

After the call, open [**Calls**](/observability/logs/call-logs) under **Logs** in the Dashboard to review the transcript, recording, and how the call ended.

## Place an outbound call (optional)

> **Note**
>
> With free Vapi numbers, only inbound calls are supported. To make outbound calls, import a number from [Twilio](/phone-numbers/import-twilio), [Telnyx](/telnyx), or [DIDWW](/phone-numbers/didww). See [Free Vapi numbers](/free-telephony) for details.

#### Dashboard

#### Open the phone number

Open the [Dashboard](https://dashboard.vapi.ai), select **Phone Numbers**, and select the imported phone number that will place the call.

#### Open the test panel

Select **Test**.

#### Configure the outbound call

Choose **Single Number**, enter your phone number, and choose an **Assistant**. You can instead choose a **Squad** when your call requires one.

#### Place the call

Select **Call** to start the call immediately, or select **Schedule Call** to place it later.

![Test Outbound Call panel in the Dashboard with Call Mode set to Single Number, a phone number field, Assistant, Squad, and Workflow selectors, and Call and Schedule Call buttons](/_fern-files/_img/594b81ece1a48000fae1cb162ac27451f9c719b9c5102d00a525bb7447401133.webp)

#### TypeScript (Server SDK)

```typescript
const call = await vapi.calls.create({
  assistantId: 'your-assistant-id',
  phoneNumberId: 'your-imported-phone-number-id',
  customer: { number: '+1234567890' },
});
console.log(call.id);
```

#### Python (Server SDK)

```python
call = client.calls.create(
    assistant_id="your-assistant-id",
    phone_number_id="your-imported-phone-number-id",
    customer={"number": "+1234567890"},
)
print(call.id)
```

#### cURL

```bash
curl -X POST "https://api.vapi.ai/call" \
  -H "Authorization: Bearer $VAPI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "assistantId": "your-assistant-id",
    "phoneNumberId": "your-imported-phone-number-id",
    "customer": { "number": "+1234567890" }
  }'
```

Your assistant will call the specified number immediately.

## Test web calling (optional)

Open the [Dashboard](https://dashboard.vapi.ai), select **Assistants**, and select the assistant you want to test. Select **Talk** to start a web call without a phone number.

![Talk button next to the Published status in the assistant editor toolbar](/_fern-files/_img/d3f7c331d69fa6a38f1e1e471bbbbd5f97f458c8dcd441ed9222a9c8f2046659.webp)

## Next steps

Now that you have a working voice assistant:

* **Get ready for production:** Follow [Path to production](/quickstart/path-to-production) to publish, test, and monitor your assistant.
* **Customize the conversation:** Update the system prompt for your use case with the [prompting guide](/prompting-guide).
* **Add tools:** Connect your assistant to external APIs and databases with [tools](/tools).
* **Change the preset:** [Model Presets](/assistants/model-intelligence/presets) optimize the transcriber, model, and voice for quality, speed, or cost.
* **Test with Simulations:** Run an AI tester through complete conversations with the [Simulations quickstart](/observability/simulations-quickstart).
* **Scale with the API:** [Create assistants](/api-reference/assistants/create) with the Vapi API.

> **Tip**
>
> Ready to integrate voice into your application? Check out the [Web calls quickstart](/quickstart/web) to embed voice calls directly in your app.