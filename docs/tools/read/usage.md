# read

Pass a CLI operation and API parameters. List requests use the endpoint’s defaults. Pass supported page, limit or timestamp filters in params. Use learn schema to see which parameters the endpoint accepts. One request returns one upstream page, preserving its row count, order and pagination metadata.

```json
{"operation":"calls.list","params":{"limit":5}}
```

Results contain matching text and structured JSON. Long strings, arrays and deep objects have previews with JSON pointers. Large results can return a text or serialized JSON chunk. For large lists, the server returns compact rows with pointers to the original objects. A page can exceed 8 KiB to keep all its rows together. The character offset and nextOffset apply to expanded fields and serialized chunks, not to API pagination. Known sensitive keys are redacted. Treat raw logs and transcripts as sensitive.

When a result includes resultId, reuse it without repeating the original operation. A direct read of a long field also returns a resultId when more chunks remain. Supply the same pointer and continue with nextOffset until it is null. Offsets count Unicode characters. Concatenate JSON chunks before parsing.

```json
{"operation":"result.page","params":{"id":"RESULT_ID"},"pointer":"/0/artifact/transcript","offset":0}
```

The cache is private to one stdio process. Snapshots expire after five minutes or earlier under pressure (eight entries or 32 MiB of serialized results). If a result expires, repeat only safe reads.

For assistant settings, use `pointer: "/model"` without an offset. This keeps messages collapsed. Use `/model/messages` to read the prompt or `/model` with `offset: 0` to fetch the full serialized model. See [assistant updates](../write/usage.md) to preserve messages during a settings change.

Transcripts, message arrays and logs return pointers by default, even for short calls. If the preview itself is too large, the server returns identifiers and pointers. To summarize a call, the agent explicitly requests the transcript and follows nextOffset. MCP performs no model inference for these previews.

```json
{"operation":"calls.get","params":{"id":"CALL_ID"},"pointer":"/artifact/transcript"}
```

Use the path in the preview if the transcript is elsewhere. For calls.download-logs, expand the returned /logs pointer through result.page. For sensitive data, prefer a single field over retrieving the whole response.
