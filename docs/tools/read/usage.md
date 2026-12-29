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

## Search one cached page

If a cached page includes transcripts, its response contains a `searchTranscripts` example. Replace `<text>` with your search term and keep the list's result ID.

After a list such as `{"operation":"calls.list","params":{"limit":40}}`, pass its `resultId` to `read` to find matching rows without loading transcripts into the conversation.

```json
{"operation":"result.search","params":{"id":"RESULT_ID","field":"/artifact/transcript","query":"refund"}}
```

The search is a case-insensitive literal substring match on one text field per row. Use a JSON pointer relative to each row and a nonblank query of up to 512 bytes. The result contains matching IDs and zero-based indices, the number of rows in the cached page, and a count of missing or non-text fields. A missing field means that row could not be checked. Use a separate detail read if needed.

Search uses only the cached, redacted page. It makes no API calls and does not fetch additional pages. It cannot detect paraphrases or infer meaning.
