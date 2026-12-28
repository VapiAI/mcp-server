> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# Google Calendar

> Connect a Vapi assistant to Google Calendar to create events by voice and check availability, letting it schedule appointments during a call.

The Google Calendar integration allows your Vapi assistant to interact with Google Calendar in two ways:

1. Create calendar events through voice commands
2. Check calendar availability for scheduling

This enables your assistant to schedule appointments, meetings, and other calendar events directly during phone calls, as well as check when you're available for meetings.

## Prerequisites

Before you can use the Google Calendar integration, you need to:

1. Have a Google Calendar account
2. Have access to the Vapi Dashboard
3. Have an assistant created in Vapi

## Setup Steps

### 1. Connect Google Calendar Account

First, you need to connect your Google Calendar account to Vapi:

1. Open the [Vapi Dashboard](https://dashboard.vapi.ai) and select **Integrations**.
2. Under **Tool Providers**, select **Google Calendar**.
3. Select **Connect** and complete the Google authorization prompts.

> **Note**
>
> The authorization process will request access to your Google Calendar to create events and check availability.

![Google Calendar integration connection screen](/_fern-files/_img/395da737930e7b912b3811f8ecc361f31a99e223b84ff0105aa6b42d24f4bc15.webp)

### 2. Create Calendar Tools

After connecting your Google Calendar account, create the tools:

1. Select **Tools** in the Dashboard, then select **Create Tool** and **Google Calendar**.
2. Choose **Create Event** or **Check Availability**. Repeat to create both tools.
3. For each tool, provide a name and description explaining when it should be invoked.

![Google Calendar Create Event tool editor with Calendar ID and Timezone fields](/_fern-files/_img/872f0b33baa70a311524feea978a0253c531d39ca938a27892907948eb188270.webp)

> **Note**
>
> The description field is crucial as it helps the AI model understand when and how to use each tool. Be specific about the scenarios and conditions when each tool should be invoked.

### 3. Add Tools to Assistant

Now, add your chosen calendar tool(s) to your assistant:

1. Select **Assistants** in the Dashboard and open your assistant.
2. Open the **Tools** tab, select **Add tool**, then choose the calendar tools you want to use.
3. Select **Publish**, review the changes, select **Next**, then select **Publish** to apply the draft.

![Assistant Tools tab with the Add tool picker filtered to a Google Calendar tool](/_fern-files/_img/a989921bdd79d7f63851036fd046f8c82e88417a21fed52c161439194f12f35b.webp)

## Tool Configurations

### Google Calendar Create Event Tool

This tool uses the following fields to create events:

* `summary`: The title or description of the calendar event
* `startDateTime`: The start date and time of the event
* `endDateTime`: The end date and time of the event
* `attendees`: A list of email addresses for people to invite to the event
* `timeZone`: The timezone for the event, defaults to UTC
* `calendarId`: The calendar ID to create the event in, defaults to the primary calendar

### Google Calendar Check Availability Tool

This tool uses the following fields to check availability:

* `startDateTime`: The start of the time range to check
* `endDateTime`: The end of the time range to check
* `timeZone`: The timezone for the availability check, defaults to UTC
* `calendarId`: The calendar ID to check availability in, defaults to the primary calendar

> **Info**
>
> All datetime fields should be provided in ISO 8601 format.

## Example Usage

Here's how the tools can be used in your assistant's configuration:

```json
{
  "model": {
    "provider": "openai",
    "model": "gpt-6-luna",
    "reasoningEffort": "none",
    "messages": [
      {
        "role": "system",
        "content": "You are a scheduling assistant. When users want to schedule an appointment, first check their availability using the Check Availability tool, then use the Create Event tool to schedule the event if they're available.\n\n- Gather date and time range to check availability.\n- To book an appointment, gather the purpose of the appointment, ex: general checkup, dental cleaning and etc.\n\nNotes\n- Use the purpose as summary for booking appointment.\n- Current date: {{now}}"
      }
    ],
    "tools": [
      {
        "type": "google.calendar.availability.check",
        "name": "checkAvailability",
        "description": "Use this tool to check calendar availability."
      },
      {
        "type": "google.calendar.event.create",
        "name": "scheduleAppointment",
        "description": "Use this tool to schedule appointments and create calendar events. Notes: - All appointments are 30 mins. \n- Current date/time: {{now}}"
      }
    ]
  }
}
```

## Best Practices

1. **Clear Instructions**: Provide clear instructions in your assistant's system message about when to use each calendar tool
2. **Error Handling**: Include fallback responses for cases where either calendar tool fails
3. **Time Zone Awareness**: Always specify the correct timezone for events and availability checks
4. **Event Details**: Ensure all required fields are properly filled when creating events
5. **Availability Flow**: Check availability before attempting to schedule events to avoid conflicts

#### [Need Help?](https://discord.gg/v5Ee6FhAZt)

Ask other developers about Google Calendar integration in the Vapi Discord community

#### [API Reference](/api-reference/tools/create)

View the complete API documentation for tools