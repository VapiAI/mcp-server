# `create_call_health_configuration_lock`

Creates a configuration lock: a hard rule that no Call Health improvement
draft may break. This page also covers writing advice and the attachments that
put either in force, since the three work together. Improvements are in early
access; see the
[improvements guide](https://docs.vapi.ai/observability/call-health-improvements).

## Two kinds of constraint

- A **configuration lock** is checked by code. A draft that breaks it is never
  shown.
- **Writing advice** is guidance in your own words, such as "keep the greeting
  under two sentences". It is given to the model that writes each draft.

Neither does anything on its own. You attach it to an assistant, and drafts
requested after that follow it. One lock or piece of advice can be attached to
many assistants.

| | Locks | Advice | Attachments |
| --- | --- | --- | --- |
| Create | `create_call_health_configuration_lock` | `create_call_health_writing_advice` | `attach_call_health_constraint` |
| List | `list_call_health_configuration_locks` | `list_call_health_writing_advice` | `list_call_health_constraint_attachments` |
| Get | `get_call_health_configuration_lock` | `get_call_health_writing_advice` | `get_call_health_constraint_attachment` |
| Remove | `delete_call_health_configuration_lock` | `delete_call_health_writing_advice` | `detach_call_health_constraint` |

Locks and advice cannot be edited. To change one, create another and delete
the old one.

## Create a lock

Give `lockedLever` (an assistant setting) or `lockedToolId` (a saved tool), and
a `lockOperator`.

`lockedLever` is one of `system_prompt`, `first_message`, `model_provider`,
`model`, `voice_provider`, `voice`, `transcriber_provider`, `transcriber`,
`transcriber_language`, `temperature`, `reasoning_effort`, `inline_tools`,
`attached_tools` and `pinned_tools`.

| `lockOperator` | `lockValue` | Meaning |
| --- | --- | --- |
| `unchanged` | leave out | Drafts may not change it |
| `equals` | text | It must be this value |
| `one_of` | a list | It must be one of these values |
| `contains_text` | text | It must contain this text |

A lock on a saved tool, or on `inline_tools`, `attached_tools` or
`pinned_tools`, can only be `unchanged`. On those three levers it means no
tools are added or removed.

Keep the model as it is:

```json
{ "lockedLever": "model", "lockOperator": "unchanged" }
```

Allow two voices:

```json
{ "lockedLever": "voice", "lockOperator": "one_of", "lockValue": ["Elliot", "Kylie"] }
```

## Put it in force

```json
{ "assistantId": "<assistant id>", "configurationLockId": "<lock id>" }
```

`attach_call_health_constraint` takes exactly one of `configurationLockId` and
`writingAdviceId`. `list_call_health_constraint_attachments` with `assistantId`
shows every rule in force for an assistant.

## Remove it

`detach_call_health_constraint` takes an attachment's `id` and takes it out of
force. The lock or advice stays and can be attached again.

`delete_call_health_configuration_lock` and `delete_call_health_writing_advice`
are permanent. Both are refused with a 409 while the constraint is attached to
any assistant: list its attachments, detach each, then delete it.

## Errors

| Status | Meaning |
| --- | --- |
| 403 | The organization does not have improvements yet (the result links the access form), or the credential lacks a permission. |
| 404 | The organization does not use Call Health, or the assistant, lock, advice or attachment was not found. |
| 409 | A delete was refused because the constraint is still attached. |
| 503 | Whether the organization uses Call Health could not be read. Try again shortly. |

No write is retried. When a create's answer is lost, look for it in the
matching list before creating it again.
