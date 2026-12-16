# `update_phone_number`

Pass the phone number's `id` and the routing `assistantId` to `update_phone_number`. This replaces
any existing assistant, squad, or workflow route. Use `list_phone_numbers` to
verify the new `assistantId`. Claude clients can prompt for approval before the update.

## Staging test

To exercise phone routing, set `VAPI_STAGING_TOKEN` to a staging API token,
`VAPI_STAGING_PHONE_NUMBER_ID` to a dedicated staging number routed only to a
saved squad, and `VAPI_STAGING_ASSISTANT_ID` to a saved assistant in the same org.
The test uses `staging-api.vapi.ai`, verifies the assistant route and that the
squad and workflow routes are clear, then restores and verifies the original squad.

```bash
RUN_VAPI_PHONE_ROUTING_TEST=1 npm run test:live:mutating -- -t 'routes a staging phone number'
```
