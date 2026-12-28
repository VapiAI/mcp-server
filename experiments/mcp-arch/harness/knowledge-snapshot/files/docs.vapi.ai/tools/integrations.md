> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# Integrations

> Connect a Vapi assistant to external services using prebuilt integrations or service guides for API Request, Model Context Protocol (MCP), and Function tools.

Vapi can connect an assistant to an external service through a prebuilt integration or a standard tool such as [API Request](/tools/api-request), [Model Context Protocol (MCP)](/tools/mcp), or [Function](/tools/custom-tools).

Use the service guides below to choose the appropriate connection pattern and configure the integration.

## Available integrations

#### [Make](/tools/integrations/make)

Connect Make through an API Request, MCP, or Function tool, depending on the data and context the scenario needs.

#### [n8n](/tools/integrations/n8n)

Connect an assistant to an n8n workflow with an API Request tool and a published webhook.

#### [Google Calendar](/tools/google-calendar)

Create calendar events and check availability so an assistant can schedule appointments on a call.

#### [Google Sheets](/tools/google-sheets)

Add rows to a spreadsheet, recording caller information and call data as it is collected.

#### [Slack](/tools/slack)

Send a message to a configured channel so your team is notified during or after a call.

#### [GoHighLevel](/tools/go-high-level)

Manage contacts, check calendar availability, and book appointments in GoHighLevel.

## Related documentation

#### [Function tools](/tools/custom-tools)

Build your own tool when no prebuilt integration covers the service you need.

#### [MCP tools](/tools/mcp)

Connect to an MCP server to give an assistant tools that are resolved at runtime.