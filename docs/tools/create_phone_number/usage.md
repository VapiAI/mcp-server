# `create_phone_number`

Pass `assistantId` to `create_phone_number`. Add a three-digit
`numberDesiredAreaCode` if the user has a preference. Omit it or pass `"any"`
to use available US local inventory. Provisioning depends on availability and
the org's plan limits.

If the requested area code is unavailable, the tool returns
`PHONE_NUMBER_AREA_CODE_UNAVAILABLE` and includes any alternate area codes
suggested by Vapi. Confirm the user's preference before trying a different
area code. If flexible provisioning finds no eligible inventory, the tool
returns `PHONE_NUMBER_INVENTORY_UNAVAILABLE`.

## Staging test

To test provisioning, set `VAPI_STAGING_TOKEN` to a private staging API token,
`VAPI_STAGING_ASSISTANT_ID` to a saved assistant in that org, and
`VAPI_STAGING_PHONE_NUMBER_AREA_CODE` to a three-digit US area code. The test
uses `staging-api.vapi.ai`, verifies the number and its route through MCP, and
releases the number after the test.

```bash
RUN_VAPI_PHONE_NUMBER_TESTS=1 npm run test:live:mutating -- -t 'provisions and reads back a staging Vapi phone number'
```
