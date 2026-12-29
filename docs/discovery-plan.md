# Permission-aware discovery plan

The preview filters operations by client policy and read-only mode. The API checks permissions on each request. The catalog may currently list operations unavailable to the signed-in user.

## Proposed behavior

Use the signed-in user's available operations when the API and CLI support discovery. Show only operations available to the current user and organization, including features enabled for them. Apply the same restrictions to tool listings, schema lookup and direct requests.

Discovery should return operation identifiers only. Keep permission checks on the API for every request, including checks that depend on a particular resource or input. Refresh the catalog when the account or organization changes. Never replay a write when refreshing permissions.

Catalog regeneration reviews the inclusive CLI surface. For an operation marked `x-fern-availability: alpha`, the reviewed row binds the CLI command and HTTP method and path to a unique OpenAPI `operationId`. A verified capability grant must match that OpenAPI ID exactly. The server uses `vapi --alpha` for inclusive schema and spec discovery and for execution of those eligible operations. Ordinary operations keep using the default CLI surface. Component lookups by name use the default spec, and operation schema lookups resolve references from the same view used to load the operation.

The local preview starts with an empty set of alpha grants. Public alpha exposure requires a reviewed catalog and an effective capability lookup bound to the same CLI identity and organization that execute the requests.

## Verification

Test users with different permissions, organizations and feature availability. Verify that changing accounts clears previous results, that disabled operations cannot be invoked directly, and that read-only mode and client restrictions always apply.
