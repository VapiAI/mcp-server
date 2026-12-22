# write

Pass the path ID in params and configuration in body. Read the object first and preserve any nested settings that the API replaces together. Verify the saved state with read.

```json
{"operation":"assistants.update","params":{"id":"ASSISTANT_ID"},"body":{"firstMessage":"Hello, how can I help?"}}
```

Deletes require explicit approval for the individual request. The server exposes no bulk delete command. Campaign creation and editing, live call updates and file uploads are excluded.

## Assistant configuration

PATCH changes the top-level fields you send. Treat model, voice and transcriber as replacements unless the endpoint explicitly guarantees a merge. An omitted nested field can disappear. Read the exact object first, for example with `read` and `{"operation":"assistants.get","params":{"id":"ASSISTANT_ID"},"pointer":"/model"}`. Retrieve all pages before editing. Rebuild only the intended section from writable fields. Do not save a preview, pointer or masked secret.

When switching providers, compare prompt support, tools, languages, streaming options and provider-specific parameters. Call out anything that cannot carry over. Re-read the saved object and verify the intended change and retained settings. MCP passes the request through without a hidden read-modify-write cycle.

If the API adds atomic nested edits, prefer an opt-in versioned PATCH contract with explicit array replacement, null handling, provider-switch rules and a version precondition. This would prevent concurrent changes being lost between a read and a write.
