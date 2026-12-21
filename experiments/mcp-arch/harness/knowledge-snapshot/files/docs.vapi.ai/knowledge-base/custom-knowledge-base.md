> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# Custom knowledge base

> Build a custom knowledge base in Vapi with your own retrieval server, using your vector database or search logic to control how an assistant finds answers.

## Overview

Custom Knowledge Bases allow you to implement your own document retrieval server, giving you complete control over how your assistant searches and retrieves information. Instead of relying on Vapi's built-in knowledge base providers, you can integrate your own search infrastructure, vector databases, or custom retrieval logic.

**With Custom Knowledge Bases, you can:**

* Use your own vector database or search infrastructure
* Implement custom retrieval algorithms and scoring
* Integrate with existing document management systems
* Apply custom business logic to document filtering
* Maintain full control over data security and privacy

## How Custom Knowledge Bases Work

Custom Knowledge Bases operate through a webhook-style integration where Vapi forwards search requests to your server and expects structured responses containing relevant documents.

#### User Query

User asks assistant a question during conversation

#### Search Request

Vapi sends search request to your custom endpoint

#### Document Response

Your server returns relevant documents or direct response

## Creating a Custom Knowledge Base

### Step 1: Create the Knowledge Base

Use the Vapi API to create a custom knowledge base configuration:

**`cURL`**

```bash title="cURL"
curl --location 'https://api.vapi.ai/knowledge-base' \
--header 'Content-Type: application/json' \
--header 'Authorization: Bearer YOUR_VAPI_API_KEY' \
--data '{
    "provider": "custom-knowledge-base",
    "server": {
        "url": "https://your-domain.com/kb/search",
        "secret": "your-webhook-secret"
    }
}'
```

**`TypeScript SDK`**

```typescript title="TypeScript SDK"
import { VapiClient } from "@vapi-ai/server-sdk";

const vapi = new VapiClient({ 
  token: process.env.VAPI_API_KEY 
});

try {
  const knowledgeBase = await vapi.knowledgeBases.create({
    provider: "custom-knowledge-base",
    server: {
      url: "https://your-domain.com/kb/search",
      secret: "your-webhook-secret"
    }
  });
  
  console.log(`Custom Knowledge Base created: ${knowledgeBase.id}`);
} catch (error) {
  console.error("Failed to create knowledge base:", error);
}
```

**`Python SDK`**

```python title="Python SDK"
import os
from vapi import Vapi

client = Vapi(token=os.getenv("VAPI_API_KEY"))

try:
    knowledge_base = client.knowledge_bases.create(
        provider="custom-knowledge-base",
        server={
            "url": "https://your-domain.com/kb/search",
            "secret": "your-webhook-secret"
        }
    )
    
    print(f"Custom Knowledge Base created: {knowledge_base.id}")
except Exception as error:
    print(f"Failed to create knowledge base: {error}")
```

### Step 2: Attach to Your Assistant

> **Note**
>
> Custom knowledge bases can **only** be attached to assistants via the API. This functionality is not available through the dashboard interface.

To attach a custom knowledge base to your assistant, update the assistant's model configuration. You must provide the **complete** model configuration including all existing messages, as partial patches are not supported for nested objects:

**`cURL`**

```bash title="cURL"
curl --location --request PATCH 'https://api.vapi.ai/assistant/YOUR_ASSISTANT_ID' \
--header 'Content-Type: application/json' \
--header 'Authorization: Bearer YOUR_VAPI_API_KEY' \
--data '{
    "model": {
        "model": "gpt-4o",
        "provider": "openai",
        "messages": [
            {
                "role": "system",
                "content": "Your existing system prompt and instructions..."
            }
        ],
        "knowledgeBaseId": "YOUR_KNOWLEDGE_BASE_ID"
    }
}'
```

**`TypeScript SDK`**

```typescript title="TypeScript SDK"
// First, get the existing assistant to preserve current configuration
const existingAssistant = await vapi.assistants.get("YOUR_ASSISTANT_ID");

const updatedAssistant = await vapi.assistants.update("YOUR_ASSISTANT_ID", {
  model: {
    ...existingAssistant.model, // Preserve existing model configuration
    knowledgeBaseId: "YOUR_KNOWLEDGE_BASE_ID" // Add knowledge base
  }
});
```

**`Python SDK`**

```python title="Python SDK"
# First, get the existing assistant to preserve current configuration
existing_assistant = client.assistants.get(id="YOUR_ASSISTANT_ID")

updated_assistant = client.assistants.update(
    id="YOUR_ASSISTANT_ID",
    model={
        **existing_assistant.model,  # Preserve existing model configuration
        "knowledgeBaseId": "YOUR_KNOWLEDGE_BASE_ID"  # Add knowledge base
    }
)
```

> **Warning**
>
> When updating an assistant's model, you must include the **complete model object** including all existing messages and configuration. The API replaces the entire model object and doesn't support partial updates for nested objects.

## Next Steps

Now that you have a custom knowledge base implementation:

* **[Implement the custom endpoint](/knowledge-base/implement-custom-endpoint):** Handle the retrieval request and return results from your server
* **[Query tool configuration](/knowledge-base/using-query-tool):** Learn advanced Query tool configurations
* **[Assistant Configuration](/assistants/quickstart):** Optimize your assistant's use of knowledge bases

> **Note**
>
> Custom Knowledge Bases require a webhook endpoint that's publicly accessible. For production deployments, ensure your server can handle concurrent requests and has appropriate error handling and monitoring in place.