# Permission-aware discovery plan

The preview filters operations by client policy and read-only mode. The API checks permissions on each request. The catalog may currently list operations unavailable to the signed-in user.

## Proposed behavior

Use the signed-in user's available operations when the API and CLI support discovery. Show only operations available to the current user and organization, including features enabled for them. Apply the same restrictions to tool listings, schema lookup and direct requests.

Discovery should return operation identifiers only. Keep permission checks on the API for every request, including checks that depend on a particular resource or input. Refresh the catalog when the account or organization changes. Never replay a write when refreshing permissions.

## Verification

Test users with different permissions, organizations and feature availability. Verify that changing accounts clears previous results, that disabled operations cannot be invoked directly, and that read-only mode and client restrictions always apply.
