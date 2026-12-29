# write

Pass the path ID in params and configuration in body. Read the object first and preserve any nested settings that the API replaces together. Verify the saved state with read.

```json
{"operation":"assistants.update","params":{"id":"ASSISTANT_ID"},"body":{"firstMessage":"Hello, how can I help?"}}
```

Deletes and simulation cancellations require explicit approval for the individual request. The server exposes no bulk delete command. Campaign creation and editing, live call updates and file uploads are excluded.

## Assistant configuration

Omit `body.model` for changes like the greeting above. Treat `model`, `voice` and `transcriber` as replacements. Read the assistant first with `read` and keep every writable setting you still need in the section you replace. Never save a preview, pointer or masked secret.

```json
{"operation":"assistants.get","params":{"id":"ASSISTANT_ID"}}
```

### Keep the system prompt

Set `preserveMessages` at the top level of `write` and omit `body.model.messages`. MCP fetches the same assistant immediately before updating it and copies the entire saved messages array, including the system prompt. The agent can leave the message preview collapsed.

This example assumes the existing model has only a provider, model name, temperature and messages. If it also has tools or other settings, include those too.

```json
{"operation":"assistants.update","params":{"id":"ASSISTANT_ID"},"preserveMessages":true,"body":{"model":{"provider":"openai","model":"gpt-4.1","temperature":0.3}}}
```

Only messages are copied. The read and update are separate requests, so a concurrent edit can still be lost.

### Edit the system prompt

Fetch the full messages array with `read`. The pointer starts at the assistant itself. Do not prefix it with `/data`.

```json
{"operation":"assistants.get","params":{"id":"ASSISTANT_ID"},"pointer":"/model/messages","offset":0}
```

If the initial assistant preview returned a `resultId`, use [result.page](../read/usage.md) with that ID and the same pointer and offset to read from one snapshot.

If a direct read returns a `nextOffset`, use its `resultId` as `params.id` in `result.page` with the same pointer. Set `offset` to each returned `nextOffset` until it is null. Join the `data` strings in order and parse the JSON once. Edit the system message and send the complete array in `body.model.messages`, keeping the other roles and their order. Omit `preserveMessages`. Use an empty array only to clear all messages.

When replacing `model`, MCP rejects requests that supply both options or neither. When switching providers, compare prompt support, tools, languages, streaming options and provider-specific parameters. Re-read the assistant to verify the change and retained settings.
