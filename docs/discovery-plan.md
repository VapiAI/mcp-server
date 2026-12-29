# Permission-aware discovery plan

The preview filters operations by client policy and read-only mode. The API checks permissions on each request. The catalog may currently list operations unavailable to the signed-in user.

## Proposed behavior

Use the signed-in user's available operations when the API and CLI support discovery. Show only operations available to the current user and organization, including features enabled for them. Apply the same restrictions to tool listings, schema lookup and direct requests.

Discovery should return operation identifiers only. Keep permission checks on the API for every request, including checks that depend on a particular resource or input. Refresh the catalog when the account or organization changes. Never replay a write when refreshing permissions.

Catalog regeneration reviews the inclusive CLI surface. For an operation marked `x-fern-availability: alpha`, the reviewed row binds the CLI command and HTTP method and path to a unique OpenAPI `operationId`. A verified capability grant must match that OpenAPI ID exactly. Scoped mode uses `vapi --alpha` for both discovery and execution so the selected command resolves in the same CLI view. Operation schema lookups resolve references from that view's permitted components.

The local preview starts in legacy mode with the default CLI catalog. In scoped mode, a fixed verified set of OpenAPI operation IDs restricts every availability level. Missing or empty capability data yields an empty operation catalog. Reviewed routing, client restrictions and read-only mode still apply. Scoped lookups resolve components referenced by allowed operations. The legacy HTTP lookup for published assistant versions and unscoped public knowledge calls are available only in legacy mode.

Scoped mode has no live capability provider in the preview. Integration must bind the capability snapshot and CLI execution to the same caller and organization. On sign-in, organization changes or revocation, retire the scoped process and its pending approvals and cached results before loading a fresh snapshot. Define capability expiry and the revocation signal before enabling a live client. Keep API authorization on every request during and after refresh.

## Verification

Test users with different permissions, organizations and feature availability. Verify that changing accounts clears previous results, that disabled operations cannot be invoked directly, and that read-only mode and client restrictions always apply.
