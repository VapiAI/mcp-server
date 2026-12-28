> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# End call phrases

> End call phrases let assistants end calls after saying configured text. Choose reliable phrases and prevent unintended transcript matches during calls.

End call phrases are configured phrases that end a call after the assistant says them. A customer can initiate the closing exchange by saying goodbye, but the customer's words do not trigger the match directly. The assistant must respond with a configured phrase, such as "have a good day."

> **Info**
>
> To let the model decide when to end the call instead, use the [Hang Up tool](/tools/hang-up). For the differences between end call phrases and the Hang Up tool, see [Compare the Hang Up tool and end call phrases](/tools/hang-up#compare-the-hang-up-tool-and-end-call-phrases).

The typical sequence is:

1. The customer indicates that the conversation is over.
2. The assistant responds with a configured end call phrase.
3. Vapi detects the phrase in the assistant's transcript.
4. Vapi waits for the assistant to finish speaking, then ends the call.

## How phrase matching works

Matching is case-insensitive and checks for each phrase as a substring of the assistant's transcript. After a match, Vapi lets the assistant finish speaking before ending the call. Specific multi-word phrases are safer than short conversational words.

Your assistant's prompt controls when it says the configured phrase. Instruct the assistant to use the phrase when the customer ends the conversation or when the assistant has completed its task.

Avoid unnecessary punctuation and whitespace inside a phrase. A short phrase such as `bye` can match unintended assistant speech and end the call too early.

## Configure via Dashboard

#### Select an assistant

Open the [Dashboard](https://dashboard.vapi.ai/assistants). Select **Assistants**, then select the assistant you want to configure.

#### Find the end call settings

Open the **Advanced** tab and expand **Messaging**. Find **End Call Message** and **End Call Phrases**.

![Vapi Dashboard Advanced tab with End Call Message set to Goodbye and End Call Phrases set to Thanks for calling. Goodbye.](/_fern-files/_img/cf7c5e0e37817cde16c182890e5a9a8124e50df44fa17efa7dc9cd0c596f6891.webp)

#### Enter end call phrases

In **End Call Phrases**, enter phrases as a comma-separated list. Use specific phrases, for example, `goodbye, take care, have a good day`.

#### Align the assistant's prompt

Instruct the assistant to say one of the configured phrases when the customer ends the conversation or the assistant completes its task.

#### Publish the assistant

Select **Publish**, review the changes, then select **Next**. Review the version and traffic settings, then select **Publish**.

## API field

Use [`endCallPhrases`](/api-reference/assistants/create#request.body.endCallPhrases) when you create or update an assistant. The field is an array of strings, and each phrase must contain 2–140 characters.

```json
{
  "endCallPhrases": [
    "goodbye",
    "take care",
    "have a good day"
  ]
}
```

## Choose phrases that avoid false matches

Use phrases that are specific to the end of a conversation. Test each phrase against the assistant's normal speech so common words do not end calls unexpectedly.

| Avoid    | Prefer                      | Why                                                                   |
| -------- | --------------------------- | --------------------------------------------------------------------- |
| `bye`    | `goodbye for now`           | A multi-word phrase is less likely to appear inside unrelated speech. |
| `done`   | `we are all done for today` | The longer phrase describes a clear conclusion.                       |
| `thanks` | `thank you for calling`     | The specific phrase is less likely to match a routine acknowledgment. |

## Compare end call phrases and the Hang Up tool

Both options let an assistant end a call, but they support different decision patterns.

| Option                         | Use when                                                                                          |
| ------------------------------ | ------------------------------------------------------------------------------------------------- |
| End call phrases               | The assistant uses simple, predictable spoken conclusions.                                        |
| [Hang Up tool](/tools/hang-up) | The model must decide when to end the call using conversation context or more complex conditions. |

## Troubleshoot unexpected call endings

| Symptom                 | Likely cause                                                                      | What to check                                                                                                  |
| ----------------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| The call ends too early | A short or common phrase matched unintended assistant speech.                     | Replace the phrase with a more specific multi-word conclusion.                                                 |
| The call does not end   | The assistant's transcript does not contain the configured phrase as a substring. | Compare the configured value with the assistant's transcript and remove unnecessary punctuation or whitespace. |

Calls ended by a matched phrase use the `assistant-said-end-call-phrase` ended reason. This is an expected call ending, not a call error.

See [call end reasons](/calls/call-ended-reason) for the complete list of ended reasons. For additional diagnostic guidance, see [Troubleshoot call errors](/calls/troubleshoot-call-errors).

## Related

* [Hang Up tool](/tools/hang-up)
* [Built-in tools](/tools/default-tools)
* [Call end reasons](/calls/call-ended-reason)
* [Troubleshoot call errors](/calls/troubleshoot-call-errors)