> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# How versioning works with assistants and tools

> Select a specific or latest tool version for an assistant, and learn how restoring an assistant also restores the tool version selections saved with it.

## How version pinning works

Assistants and tools are [versioned independently](/assistants/versioning), but an assistant configuration records which version of each tool to use. You can select a numbered version or **Current**, which appears as **Latest** when the menu is closed. When you publish the assistant, Vapi saves those selections in the assistant version.

## Choose a tool version in the Dashboard

#### Open the assistant

Open the [Dashboard](https://dashboard.vapi.ai), select **Assistants**, and select the assistant that uses the tool.

#### Open the Tools tab

Select **Tools**.

#### Choose the tool version

Under **Assign Tool Version**, open the version menu for the tool. Choose one of these options:

* **Current**: Always use the tool's current version. The closed menu displays **Latest**.
* **Numbered version**: Pin the assistant to a specific version, such as **v3**. The assistant stays on that version until you change the selection and publish the assistant again.

![Jamie assistant Tools tab with the Assign Tool Version menu open for a transfer call tool](/_fern-files/_img/4dd903b3a9604388e4e53ff2455a5a88b5c676732b2fd6bad3dde0477cba9ab3.webp)

#### Publish the assistant

Select **Publish** and complete the publish flow to save the tool version selection in a new assistant version.

## Use the latest tool version through the API

When you [create](/api-reference/assistants/create) or [update](/api-reference/assistants/update) an assistant through the API, omit the tool version to use **Latest**. The assistant then uses the newest published version of that tool.

## How restoring an assistant affects tools

When you restore an assistant version, Vapi immediately creates a new current assistant version with its saved tool version selections. A specific tool version returns to the saved selection. A tool set to **Latest** continues to use its newest published version.

For example:

* At **v6**, the assistant uses **Tool A v4** and **Tool B v6**.
* The assistant's **v5** configuration used **Tool A v2** and **Tool B v4**.
* You restore assistant **v5**. Vapi creates assistant **v7**, makes it current, and restores the selections for Tool A v2 and Tool B v4.
* If Tool B was set to **Latest** in assistant v5, it continues to use the newest published Tool B version.

## Next steps

#### [Versioning overview](/assistants/versioning)

Save, publish, and restore versions of your assistants and tools.

#### [Versioning with assistants](/assistants/versioning/versioning-assistants)

Publish, view history, and restore versions of an assistant.

#### [Versioning with tools](/assistants/versioning/versioning-tools)

Publish, view history, and restore versions of a tool.