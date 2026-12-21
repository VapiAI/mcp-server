> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# Handoff tool

> Transfer a Vapi call between assistants with the handoff tool, covering destination types, context management, and configuration for multi-agent squads.

The Handoff tool transfers a live call from one assistant to another. This section covers where a handoff can go, what conversation context and variables travel with it, what the caller hears while it happens, and what to check when a handoff never fires.

## Overview

The Handoff tool transfers calls between assistants during a conversation. You can:

* Transfer to a specific assistant by ID or by name (within a squad)
* Transfer to an entire squad with a designated entry assistant
* Support multiple destination options for the AI to choose from
* Determine the destination dynamically at runtime via a webhook
* Control what conversation history the next assistant receives
* Extract structured variables from the conversation for downstream use
* Configure spoken messages for each phase of the handoff
* Reject handoff attempts based on conversation state

## In this section

#### [Configure handoff destinations](/squads/handoff/destinations)

Declare where a handoff can go, from a fixed assistant to a runtime webhook decision.

#### [Pass context and variables](/squads/handoff/context-and-variables)

Control which conversation history and extracted variables reach the next assistant.

#### [Configure messages and rejection rules](/squads/handoff/messages-and-rejection)

Set what the caller hears during a handoff and when a handoff attempt is blocked.

#### [Troubleshoot handoffs](/squads/handoff/troubleshooting)

Diagnose handoffs that never fire, starting with the system prompt.