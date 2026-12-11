# `create_phone_number`

Pass `numberDesiredAreaCode` and `assistantId` to `create_phone_number`. The
area code must be a three-digit string. Provisioning depends on availability and
the org's plan limits. If Vapi suggests other area codes, the tool includes them
in the error so the agent can retry with an alternative.

## Live fixture test

To test provisioning, set `VAPI_TEST_TOKEN` to a private test API token,
`VAPI_TEST_ASSISTANT_ID` to a saved assistant in that org, and
`VAPI_TEST_PHONE_NUMBER_AREA_CODE` to a three-digit US area code. Set
`VAPI_TEST_API_ORIGIN` to the dedicated test API origin. The test verifies the number
and its route through MCP, then releases it.

```bash
RUN_VAPI_PHONE_NUMBER_TESTS=1 npm run test:live:mutating -- -t 'provisions and reads back a test Vapi phone number'
```
