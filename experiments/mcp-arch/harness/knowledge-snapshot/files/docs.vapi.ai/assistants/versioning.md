> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# Versioning

> Versioning saves published assistant and tool configurations so you can make changes in a draft, review their history, and restore an earlier version.

Versioning lets you change an [assistant](/assistants/quickstart) or [tool](/tools) without affecting live calls. Publish the draft when it is ready, review earlier versions, or restore an earlier configuration.

## The versioning lifecycle

Assistants and tools both support drafts, publishing, and version history:

* **Draft**: Contains your unpublished changes. Drafts are per user, so your edits stay separate from your teammates'. Draft changes do not affect live calls.
* **Publish**: Creates a new version from the draft. The new version becomes the current published version.
* **History**: Keeps every published version so you can review what changed and when.
* **Restore an assistant**: Immediately creates a new current version from an earlier configuration and replaces any draft changes.
* **Restore a tool**: Loads an earlier configuration into the draft. Publish the restored draft to create the next current version.

> **Note**
>
> The **current** version is the configuration used by live calls. Publishing a draft makes the new version current. Restoring an assistant version creates a new current version immediately.

## Which version a call uses

* **Inbound calls** use the assistant's current published version. You cannot select another version for an inbound call.
* **Outbound and web calls** use the current published version by default. To use a specific published version, pass `assistantVersion` with `assistantId` in the [create call request](/api-reference/calls/create).

## Next steps

#### [Versioning with assistants](/assistants/versioning/versioning-assistants)

Publish, view history, and restore versions of an assistant.

#### [Versioning with tools](/assistants/versioning/versioning-tools)

Publish, view history, and restore versions of a tool.

#### [How versioning works with assistants and tools](/assistants/versioning/versioning-with-assistants-and-tools)

Choose the tool versions an assistant uses and learn how restoring an assistant affects them.

#### [Versioning with squads](/assistants/versioning/versioning-with-squads)

Save versions of a squad, review its history, and pin members to assistant versions.