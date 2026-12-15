> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# Understanding Call Concurrency

> Learn how concurrency slots work, how to stay within the default limit, and how to raise capacity for larger campaigns.

## Overview

Call concurrency represents how many Vapi calls can be active at the same time. Each call occupies one slot, similar to using a finite set of phone lines.

**In this guide, you'll learn to:**

* Understand the default concurrency allocation and when it is usually sufficient
* Keep outbound and inbound workloads within your subscription's concurrency limit
* Increase capacity with concurrent call line add-ons
* Inspect concurrency data through API responses and analytics queries

## What is concurrency?

Usage only or your Success Package determines how many concurrent call slots your subscription includes. When all slots are busy, you cannot start an outbound call or accept an inbound call until a slot becomes available. See [Pricing and Success Packages](/billing/pricing-and-success-packages#whats-included) for the included limits.

> **Note**
>
> Call concurrency is measured at the subscription level, and all organizations in a subscription share it. On legacy accounts, each organization has its own subscription, so each organization has its own limit of 10 included concurrent call lines. Legacy accounts can add more with [reserved concurrency](/billing/purchase-call-concurrency).

#### Inbound agents

Rarely hit concurrency caps unless traffic surges (launches, seasonal spikes).

#### Outbound agents

More likely to reach limits when running large calling batches.

These limits help keep calls reliable for every customer. You can increase concurrency by adding concurrent call lines to your subscription.

## Managing concurrency

### Outbound campaigns

Batch long lead lists into smaller chunks (for example, 50–100 numbers) and run those batches sequentially. This keeps your peak concurrent calls near the default limit while still working through large sets quickly.

### High-volume operations

If you regularly need more simultaneous calls, compare the concurrency included with each Success Package or purchase concurrent call line add-ons.

> **Tip**
>
> Use billing reports to pair minute usage with concurrency spikes so you can upgrade before calls are blocked.

## Increase your concurrency limit

Usage only and your optional Success Package determine the concurrency included with your subscription. You can purchase concurrent call line add-ons for more capacity. See [Buy capacity add-ons](/billing/manage-packages-and-add-ons#buy-capacity-add-ons). The Dashboard shows when the additional capacity takes effect before you confirm the purchase.

## View concurrency in call responses

When you create a call with `POST /call`, the response includes a `subscriptionLimits` object that shows the current state of your subscription.

### Example request

```bash
curl 'https://api.vapi.ai/call' \
  -H 'authorization: Bearer {VAPI-PRIVATE-TOKEN}' \
  -H 'content-type: application/json' \
  --data-raw '{
    "assistantId": "4a170597-a0c2-4657-8c32-cb93f080cead",
    "customer": {"number": "+918936850777"},
    "phoneNumberId": "c6ea6cb0-0dfb-4a65-918f-6a33abb54b64"
  }'
```

### Example response snippet

```json
{
  "subscriptionLimits": {
    "concurrencyBlocked": false,
    "concurrencyLimit": 10,
    "remainingConcurrentCalls": 9
  },
  "id": "019a9046-121e-766d-bd1f-84f3ccc309c1",
  "status": "queued"
}
```

### Field reference

* **`concurrencyBlocked`** — `true` if the call could not start because all slots were full.
* **`concurrencyLimit`** — Total concurrent call slots currently available to your subscription.
* **`remainingConcurrentCalls`** — How many subscription slots were open at the time you created the call.

Build monitoring around these values to alert when you approach the cap.

## Track concurrency with the Analytics API

Use the `/analytics` endpoint to review historical concurrency usage and spot patterns that justify more capacity.

### Example request

```bash
curl 'https://api.vapi.ai/analytics' \
  -H 'authorization: Bearer {VAPI-PRIVATE-TOKEN}' \
  -H 'content-type: application/json' \
  --data-raw '{
    "queries": [{
      "name": "Number of Concurrent Calls",
      "table": "subscription",
      "timeRange": {
        "start": "2025-10-16T18:30:00.000Z",
        "end": "2025-11-17T05:31:10.184Z",
        "step": "day"
      },
      "operations": [{
        "operation": "max",
        "column": "concurrency",
        "alias": "concurrency"
      }]
    }]
  }'
```

### Example response

```json
[{
  "name": "Number of Concurrent Calls",
  "timeRange": {
    "start": "2025-10-16T18:30:00.000Z",
    "end": "2025-11-17T05:31:10.184Z",
    "step": "day",
    "timezone": "UTC"
  },
  "result": [
    { "date": "2025-11-05T00:00:00.000Z", "concurrency": 0 },
    { "date": "2025-11-10T00:00:00.000Z", "concurrency": 1 },
    { "date": "2025-11-17T00:00:00.000Z", "concurrency": 1 }
  ]
}]
```

Adjust the `timeRange.step` to inspect usage by hour, day, or week. Peaks that align with campaign launches, seasonality, or support events highlight when you should reserve additional call lines.

## Next steps

#### [Call queue management](/calls/call-queue-management)

Build a Twilio queue to buffer calls when you hit concurrency caps.

#### [Outbound campaign planning](/outbound-campaigns/overview)

Design outbound strategies that pair batching with analytics.

#### [Buy more call lines](/billing/manage-packages-and-add-ons#buy-capacity-add-ons)

Add concurrent call lines to raise your subscription's concurrency.