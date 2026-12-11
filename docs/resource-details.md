# Select resource fields

Use `id` for the resource a tool reads or updates. Older target arguments
such as `assistantId`, `callId`, `phoneNumberId`, and `toolId` still work
as deprecated aliases. If you send both names, their values must match.
Keep named IDs for related resources, such as `assistantId` when routing a
phone number or `runId` when reading an item in a simulation run.

`get_call`, `get_tool`, and `get_phone_number` keep their existing response shapes
by default. Pass `fields` to return up to six selected API field paths, or
`["*"]` for all fields. Use dot paths such as `function.parameters` or JSON
Pointer paths such as `/function/parameters/properties/a.b` for keys containing
periods or slashes (`~1` represents `/`, and `~0` represents `~`). Missing
fields appear in `_mcp.unavailableFields`. Credentials pass through the shared
redaction boundary.

Use `artifact.transcript` or `artifact.messages` to read call history. Each
requested field is returned in full, including strings and arrays. To reduce
context use, request only the fields you need. Claude Code
[saves large successful results to a local file](https://code.claude.com/docs/en/mcp#mcp-output-limits-and-warnings)
and gives the agent the path to read.
