---
name: vapi
description: Build AI voice assistants and phone agents with Vapi. Use this skill when users want to create voice agents, phone bots, IVR systems, outbound calling campaigns, or any voice-based AI application.
---

# Vapi - AI Voice Assistant Builder

Build AI-powered voice assistants, phone agents, and conversational AI applications with Vapi.

## Workflow

### 1. Check for the Vapi MCP Server

Check whether a Vapi MCP server is connected by discovering tools such as `list_assistants`. MCP hosts may namespace displayed tool names with the configured server name.

If the server is unavailable, tell the user to configure one of these supported connections in their MCP host:

- Local stdio command: `npx -y @vapi-ai/mcp-server`, with `VAPI_TOKEN` set in the server environment
- Remote Streamable HTTP: `https://mcp.vapi.ai/mcp`, with an `Authorization: Bearer <VAPI_TOKEN>` header

Tell the user to reload or restart their MCP host if it requires that after configuration.

### 2. Confirm Vapi Credentials

If a tool returns an authentication error, tell the user to configure a Vapi API key as `VAPI_TOKEN` for a local server or as the bearer token for the remote server. Then retry after reloading the connection if required by the host.

### 3. Build the Voice Assistant

Use `search_skills` to find the relevant public Vapi workflow, then `load_skill`
to read its instructions and any relevant supporting files from its returned
file list.

If the connected server does not yet expose these tools, fetch the latest
[Prompt Guide](https://raw.githubusercontent.com/VapiAI/mcp-server/main/skill/PROMPT_GUIDE.md)
for voice assistant prompting guidance.

## Available Tools

### Documentation
- `ask_vapi_docs` - Retrieve current documentation passages and source URLs through Fern

### Assistants
- `list_assistants` - List all assistants
- `get_assistant` - Get assistant details
- `create_assistant` - Create new assistant
- `update_assistant` - Update assistant

### Calls
- `list_calls` - List call history
- `get_call` - Get call details
- `create_call` - Start outbound call

### Phone Numbers
- `list_phone_numbers` - List phone numbers and their configured routing IDs
- `get_phone_number` - Get phone number details
- `create_phone_number` - Provision a free Vapi-managed US number for a saved assistant
- `update_phone_number` - Route an existing number's inbound calls to a saved assistant

### Tools (Function Calling)
- `list_tools` - List custom tools
- `get_tool` - Get tool details
- `create_tool` - Create tool for API integration
- `update_tool` - Update tool

### Public Skills
- `search_skills` - Search public Vapi skills, or browse with an empty query
- `load_skill` - Read a skill or a supporting file without installing it

### Simulations

- `list_simulation_personalities` - List simulated callers
- `create_simulation_personality` - Create a simulated caller with a tester assistant
- `list_simulation_scenarios` - List tester scripts and evaluations
- `create_simulation_scenario` - Create a tester script and evaluations
- `list_simulations` - List scenario/personality pairs
- `create_simulation` - Pair a scenario with a personality
- `list_simulation_suites` - List groups of simulations
- `create_simulation_suite` - Group simulations into a suite
- `run_simulations` - Run simulations or suites against an assistant or squad
- `list_simulation_runs` - List runs and filter by status or target
- `get_simulation_run` - Get run status and item summaries
- `get_simulation_run_item` - Get a full item including transcript and results

Create a personality and scenario, pair them in a simulation, then run it against
an assistant or squad. Correct fields reported by structured validation errors
and retry. Use the item tool for full transcripts after inspecting run status.

## Workflow Examples

**User:** "I want to build a voice assistant that can schedule appointments"

**Agent workflow:**
1. Check for Vapi MCP -> configure a connection if needed
2. Confirm `VAPI_TOKEN` is configured if the tools return authentication errors
3. Fetch the prompt guide for best practices
4. Ask about their business to understand context
5. Create an assistant with a scheduling-focused prompt
6. Route an existing number with `update_phone_number` or request a free US number with `create_phone_number`. Include the user's preferred area code when they have one. For `PHONE_NUMBER_AREA_CODE_UNAVAILABLE`, confirm an alternate area code or that any available US number works before retrying.
7. Help create calendar integration tools if needed

**User:** "Make me a phone bot that answers questions about my business"

**Agent workflow:**
1. Ensure Vapi MCP is connected and authenticated
2. Fetch the prompt guide for best practices
3. Ask about the business: name, services, hours, common questions
4. Craft a system prompt following the guidelines
5. Create the assistant
6. Attach an existing number with `update_phone_number` or use `create_phone_number` for a new free US number. Verify its `assistantId` with `list_phone_numbers`.
7. Offer to test with a sample call
