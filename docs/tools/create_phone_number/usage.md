# `create_phone_number`

Pass `numberDesiredAreaCode` and `assistantId` to `create_phone_number`. The
area code must be a three-digit string. Provisioning depends on availability and
the org's plan limits. If Vapi suggests other area codes, the tool includes them
in the error so the agent can retry with an alternative.

## Staging test

To test provisioning, set `VAPI_STAGING_TOKEN` to a private staging API token,
`VAPI_STAGING_ASSISTANT_ID` to a saved assistant in that org, and
`VAPI_STAGING_PHONE_NUMBER_AREA_CODE` to a three-digit US area code. The test
uses `staging-api.vapi.ai`, verifies the number and its route through MCP, and
releases the number after the test.

```bash
RUN_VAPI_PHONE_NUMBER_TESTS=1 npm run test:live:mutating -- -t 'provisions and reads back a staging Vapi phone number'
```
