# write

Pass the path ID in params and configuration in body. Read the object first and preserve any nested settings that the API replaces together. Verify the saved state with read.

```json
{"operation":"assistants.update","params":{"id":"ASSISTANT_ID"},"body":{"firstMessage":"Hello, how can I help?"}}
```

Deletes require explicit approval for the individual request. The server exposes no bulk delete command. Campaign creation and editing, live call updates and file uploads are excluded.
