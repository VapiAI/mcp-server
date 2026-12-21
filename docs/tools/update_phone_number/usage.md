# `update_phone_number`

Pass the phone number's `id` and the routing `assistantId` to `update_phone_number`. This replaces
any existing assistant, squad, or workflow route. Use `list_phone_numbers` to
verify the new `assistantId`. Claude clients can prompt for approval before the update.

## Live fixture test

To exercise phone routing, set `VAPI_TEST_TOKEN` to a test API token,
`VAPI_TEST_PHONE_NUMBER_ID` to a dedicated test number routed only to a
saved squad, and `VAPI_TEST_ASSISTANT_ID` to a saved assistant in the same org.
Set `VAPI_TEST_API_ORIGIN` to the dedicated test API origin. The test verifies
the assistant route and checks that the squad and workflow routes are clear.
It then restores and verifies the original squad.

```bash
RUN_VAPI_PHONE_ROUTING_TEST=1 npm run test:live:mutating -- -t 'routes a test phone number'
```
