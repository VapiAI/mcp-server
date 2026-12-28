> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# Background messages

> Silently add information to a Vapi call's chat history without notifying the user, logging button presses, actions, or context updates during the conversation.

## Overview

Background messages let you add information to the chat history without interrupting or notifying the user. This is useful for logging actions, tracking background events, or updating conversation context silently.

For example, you might want to log when a user presses a button or when a background process updates the conversation. These messages help you keep a complete record of the conversation and system events, all without disrupting the user experience.

#### Add a Button to Trigger the Message

Add a button to your interface with an `onClick` event handler that will call a function to send the system message:

```html
<button id="log-action" onClick="logUserAction()">Log Action</button>
```

#### Log the Action as a System Message

When the button is clicked, the `logUserAction` function will silently insert a system message into the chat history:

```js
function logUserAction() {
  // Function to log the user action
  vapi.send({
    type: "add-message",
    message: {
      role: "system",
      content: "The user has pressed the button, say peanuts",
    },
  });
}
```

* `vapi.send`: The primary function to interact with your assistant, handling various requests or commands.
* `type: "add-message"`: Specifies the command to add a new message.
* `message`: This is the actual message that you want to add to the message history.
  * `role`: "system" Designates the message origin as 'system', ensuring the addition is unobtrusive. Other possible values of role are 'user' | 'assistant' | 'tool' | 'function'
  * `content`: The actual message text to be added.

#### Practical Use Cases

* Silent logging of user activities.
* Contextual updates in conversations triggered by background processes.
* Non-intrusive user experience enhancements through additional information provision.