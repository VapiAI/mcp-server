# Tool configuration

Tool configuration uses API field names and nesting. `create_tool` accepts the
API request object directly; `update_tool` takes `id` plus API update fields.
`toolId` is a deprecated alias. If you supply both identifiers, they must match.
For example, `create_tool({"type":"dtmf","sipInfoDtmfEnabled":true})` creates a
capability the voice assistant can use during a conversation.

The initial catalog lists the top-level fields and required inputs for each type.
Each variant's title is the name to pass to `read_vapi` with mode `get_api_schema`. For a handoff,
use `assistantId` for a saved assistant. For a dynamic handoff with an inline
`assistant`, look up its shape with
`read_vapi({"mode":"get_api_schema","tool":"create_tool","name":"TransientAssistantDTO"})`.
The server checks the complete configuration on every write. When an update
omits `type`, validation uses the saved tool's type.

Discover the variants supported by this MCP version with
`read_vapi({"mode":"search_api_schema","tool":"create_tool"})` or `read_vapi({"mode":"search_api_schema","tool":"update_tool"})`.
Then request a returned schema name, for example
`read_vapi({"mode":"get_api_schema","tool":"create_tool","name":"CreateFunctionToolDTO"})`, and
follow `referencedSchemas` using the same `tool` argument. Schema lookups include
published examples and selected worked requests. The optional `create-tool`
skill offers further examples in supporting files loaded on demand.

The tool snapshot ships with the package. The [OpenAPI validation guide](../../openapi-validation.md) documents how to refresh it.

The 0.4.0 payload shape still works and is deprecated. The advertised input
schema describes only the current shape, and a call that uses the 0.4.0 shape
gets a deprecation notice at the end of its result. Use `metadata` for SMS
and `destinations` for transfers at the top level. Move `function.server` to
top-level `server` and put function names and descriptions under `function`.
Pass fields from `apiRequest` and `additionalFields` directly at the top level.

## Update a saved tool

Sparse edits to `function`
and `server` preserve existing object fields; explicitly supplied nested values
such as `parameters` or `headers` replace those values. When changing a
server's URL origin, supply a different `server.credentialId` or set it to
`null` to remove the stored credential. A same-origin edit preserves an
omitted credential ID.
