> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# Mistral

> Connect Mistral to Vapi to use Mistral Large and Mistral Small as your voice agent's language model. Configure it in the dashboard.

Mistral is a large language model provider whose models generate your voice agent's responses. This page covers what Mistral is and the models it supports.

## What is Mistral

Mistral builds a family of large language models. On Vapi, you select a Mistral model as the LLM for a voice agent from the dashboard.

You can use Mistral through Vapi's default integration, or use your own Mistral account by connecting it in [Integrations](/providers/integrations).

## Language model

In an assistant's model settings in the [Vapi Dashboard](https://dashboard.vapi.ai), select **Mistral** as the provider, then choose a model.

For additional API configuration options, see [Create Assistant](/api-reference/assistants/create) in the API reference.

| Model         | Model ID               |
| ------------- | ---------------------- |
| Mistral Large | `mistral-large-latest` |
| Mistral Small | `mistral-small-latest` |

## Related

#### [Model providers](/providers/model/overview)

Compare every LLM provider Vapi supports.