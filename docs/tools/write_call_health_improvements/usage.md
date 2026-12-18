# `write_call_health_improvements`

Runs one Call Health improvement write per call. `operation` names the write,
`id` and `version` say what it acts on, and `body` is the API's own request
body. It is listed with the Call Health tools (`VAPI_MCP_CALL_HEALTH=true`, or
`{ callHealth: true }`).

The body fields of each operation are not in the tool list. Read them with
[`read_call_health_improvements`](../read_call_health_improvements/usage.md)
and `{ "resource": "guide" }`.

## Operations

| `operation` | `id` | `body` | Route |
| --- | --- | --- | --- |
| `request_improvement` | none | `assistantId`, `issueIds`, `requestText` | `POST /call-health/improvement` |
| `request_improvement` | the improvement | `changeRequestReason`, `requestText`, `parentVersion`, `issueIds` (all optional) | `POST /call-health/improvement/{id}/versions` |
| `report_steps` | the improvement, with `version` | `steps` | `PATCH /call-health/improvement/{id}/versions/{version}` |
| `create_configuration_lock` | none | `lockedLever` or `lockedToolId`, `lockOperator`, `lockValue` | `POST /call-health/configuration-lock` |
| `delete_configuration_lock` | the lock | none | `DELETE /call-health/configuration-lock/{id}` |
| `create_writing_advice` | none | `adviceText` | `POST /call-health/writing-advice` |
| `delete_writing_advice` | the advice | none | `DELETE /call-health/writing-advice/{id}` |
| `attach_constraint` | none | `assistantId`, and `configurationLockId` or `writingAdviceId` | `POST /call-health/constraint-attachment` |
| `detach_constraint` | the attachment | none | `DELETE /call-health/constraint-attachment/{id}` |

## Examples

Ask for a fix:

```json
{
  "operation": "request_improvement",
  "body": { "assistantId": "<assistant id>", "issueIds": ["<issue id>"], "requestText": "Keep the greeting." }
}
```

Lock the model, then put the lock in force for an assistant:

```json
{ "operation": "create_configuration_lock", "body": { "lockedLever": "model", "lockOperator": "unchanged" } }
```

```json
{ "operation": "attach_constraint", "body": { "assistantId": "<assistant id>", "configurationLockId": "<lock id>" } }
```

Report a step after saving it with `update_assistant`:

```json
{
  "operation": "report_steps",
  "id": "<improvement id>",
  "version": "v1",
  "body": { "steps": [{ "id": "<step id>", "appliedAssistantVersionId": "<assistant version id>" }] }
}
```

## Behavior

- **Validation.** Each body is checked against the API's rules before any
  request. A wrong or unknown field is named with its path, such as
  `body.lockValue`.
- **Confirmation.** The tool is marked destructive and asks the user before
  each call in clients that support it. A request starts a drafting run that
  counts against the organization's limits, a lock or advice binds every later
  draft, and a delete is permanent.
- **Sent once.** No write is retried: these routes take no idempotency key.
  When a write's outcome is unknown, the result says which read shows whether
  it applied.
- **Deletes.** A lock or advice that is still attached to an assistant is
  refused with a 409. Detach it everywhere first. Locks and advice cannot be
  edited: create another and delete the old one.
- **Limits.** A 429 means a request limit is full and nothing was written.
  Read `{ "resource": "limits" }` and wait.

## Errors

| Status | Meaning |
| --- | --- |
| 403 | The organization is not in the improvements beta (the result links the access form), or the credential lacks a permission. |
| 404 | The organization does not use Call Health, or something named was not found. |
| 409 | `parentVersion` is still drafting or failed; a step report conflicts with what is recorded; or a delete was refused because the constraint is attached. |
| 422 | An issue is not open, the assistant has no published version, or a step report cannot be right. |
| 429 | A request limit is full. |
| 503 | Whether the organization uses Call Health could not be read. Try again shortly. |
