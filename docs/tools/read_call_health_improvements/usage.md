# `read_call_health_improvements`

Reads everything about Call Health improvements: improvements and their
versions, the request limits, and the constraints drafts follow. It is listed
with the Call Health tools (`VAPI_MCP_CALL_HEALTH=true`, or
`{ callHealth: true }`). Improvements are in private beta; see the
[improvements guide](https://docs.vapi.ai/observability/call-health-improvements).

Its partner is [`write_call_health_improvements`](../write_call_health_improvements/usage.md).

## Start with the guide

```json
{ "resource": "guide" }
```

The guide makes no API request. It returns the concepts (improvement, version,
step, configuration lock, writing advice, attachment), the order of work, and
the body fields of every write operation. The tool list leaves all of that out
so connections that never use improvements don't carry it. The field lists are
generated from the schemas that validate each write.

## Resources

`id` reads one item. Without it the tool lists.

| `resource` | Arguments | Route |
| --- | --- | --- |
| `improvements` | `assistantId` | `GET /call-health/assistant/{id}/improvement` |
| `improvements` | `id` | `GET /call-health/improvement/{id}` |
| `improvements` | `id`, `version` | `GET /call-health/improvement/{id}/versions/{version}` |
| `limits` | none | `GET /call-health/improvement/limit` |
| `configuration_locks` | none, or `id` | `GET /call-health/configuration-lock`, `.../{id}` |
| `writing_advice` | none, or `id` | `GET /call-health/writing-advice`, `.../{id}` |
| `constraint_attachments` | none, any of `assistantId`, `configurationLockId`, `writingAdviceId`, or `id` | `GET /call-health/constraint-attachment`, `.../{id}` |

An argument a resource does not take is refused before any request.

## Reading a draft

A request returns a version in state `drafting`. Read it until the state
changes:

```json
{ "resource": "improvements", "id": "<improvement id>", "version": "v1" }
```

Inside an improvement, versions are in brief: `draftingStage`, `issues`,
`candidateAssistantConfiguration` and every `result` are null there. Read one
version by its label for the full draft.

## Response fields

Responses are the API's, with three fields renamed because the server masks any
field whose name contains `key` or `auth`:

| API field | Returned as |
| --- | --- |
| `questionsForAuthor` | `questions` |
| `evidence[].benchmarkKey` | `evidence[].benchmark` |
| `evidence[].knowledgeEntryKey` | `evidence[].knowledgeEntry` |

## Errors

| Status | Meaning |
| --- | --- |
| 403 | The organization is not in the improvements beta (the result links the access form), or the credential lacks a permission. |
| 404 | The organization does not use Call Health, or the ID was not found. |
| 503 | Whether the organization uses Call Health could not be read. Try again shortly. |
