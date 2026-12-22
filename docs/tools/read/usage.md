# read

Pass a CLI operation and API parameters. Lists default to ten when the endpoint supports limit. Use endpoint-specific filters from learn schema.

```json
{"operation":"calls.list","params":{"limit":5}}
```

Results contain matching text and structured JSON. Long strings, arrays and deep objects have previews with JSON pointers. Large results can return a text or serialized JSON chunk. The data envelope stays under 8 KiB before MCP wraps it. Known sensitive keys are redacted. Treat raw logs and transcripts as sensitive.

When a result includes resultId, reuse it without repeating the original operation. Supply the returned pointer and continue with nextOffset until it is null. Offsets count Unicode characters. Concatenate JSON chunks before parsing.

```json
{"operation":"result.page","params":{"id":"RESULT_ID"},"pointer":"/0/artifact/transcript","offset":0}
```

The cache is private to one stdio process. Snapshots expire after five minutes or earlier under pressure (eight entries or 32 MiB of serialized results). If a result expires, repeat only safe reads.
