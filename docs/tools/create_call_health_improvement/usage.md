# `create_call_health_improvement`

Asks Call Health to draft a fix for one or more of an assistant's open issues.
The draft says why the issues happen, what to change and what may get worse,
as ordered steps to apply. Improvements are in early access; see the
[improvements guide](https://docs.vapi.ai/observability/call-health-improvements).
The improvement tools are listed with the Call Health tools
(`VAPI_MCP_CALL_HEALTH=true`, or `{ callHealth: true }`).

## From an issue to a result

| Step | Tool |
| --- | --- |
| Find the assistant's open issues | `list_call_health_issues` |
| Check there is room to ask | `get_call_health_improvement_limits` |
| Ask for a fix | `create_call_health_improvement` |
| Read the draft until its state is no longer `drafting` | `get_call_health_improvement` |
| Apply each step | `update_assistant`, `update_tool`, `create_tool` |
| Say which steps you applied | `report_call_health_improvement_steps` |
| Read the result later | `get_call_health_improvement` |
| Ask again if the draft is not right | `create_call_health_improvement_version` |
| Find an earlier request | `list_call_health_improvements` |

## Ask for a fix

```json
{
  "assistantId": "<assistant id>",
  "issueIds": ["<issue id>"],
  "requestText": "Keep the greeting."
}
```

The result is the improvement with version `v1` in state `drafting`. Drafting
runs in the background. Each request counts against the organization's two
limits (versions drafting at once, and versions requested in a rolling 24
hours), so the tool asks the user first in clients that support it.

## Read the draft

`get_call_health_improvement` with the improvement's `id` returns the
improvement, with every version in brief, and its newest version in full. Pass
`version` (`v1`, `v2`, ...) for one version only.

A drafted version holds `title`, `rootCause`, `proposedFix`, `possibleRisk`,
`questions`, `evidence` and `steps`. Each step is exactly one of:

| Step field | Apply it with | Report it with |
| --- | --- | --- |
| `assistantChange` | one `update_assistant` save | `appliedAssistantVersionId` |
| `toolChange` | one `update_tool` save | `appliedToolVersionId` |
| `newTool` | `create_tool` | `appliedToolVersionId` |
| `externalFix` | work on your own system | `appliedExternallyAt` |

Words in angle brackets are placeholders, listed on the step. Put the real
value in before saving.

## Report the steps

```json
{
  "id": "<improvement id>",
  "version": "v1",
  "steps": [{ "id": "<step id>", "appliedAssistantVersionId": "<assistant version id>" }]
}
```

Each entry takes exactly one field. To undo, send the matching `reverted...`
field. All entries are recorded or none, and repeating a report changes
nothing. Once steps are reported, the version's `result` compares calls from
before and after.

## Ask again

`create_call_health_improvement_version` takes the improvement's `id`, a
`changeRequestReason` and, in `requestText`, what should be different. Use it
to answer a version's questions too. For a rule every later draft must follow,
create a [configuration lock or writing advice](../create_call_health_configuration_lock/usage.md)
instead.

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
| 403 | The organization does not have improvements yet (the result links the access form), or the credential lacks a permission. |
| 404 | The organization does not use Call Health, or something named was not found. |
| 409 | `parentVersion` is still drafting or failed, or a step report conflicts with what is recorded. |
| 422 | An issue is not open, the assistant has no published version, or a step report cannot be right. |
| 429 | A request limit is full and nothing was written. Read `get_call_health_improvement_limits` and wait. |
| 503 | Whether the organization uses Call Health could not be read. Try again shortly. |

No write is retried: these routes take no idempotency key. When a request's
answer is lost, look for it with `list_call_health_improvements` before asking
again.
