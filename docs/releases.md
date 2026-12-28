# Releasing the package

Use a Conventional Commit title, optionally prefixed with a Linear issue.
CI checks titles on pull requests targeting `main`. The repository uses
squash merges and defaults the commit message to the PR title and description.
Keep the suggested title and any breaking footer when merging. For example:

```text
[AX-123] feat(tools)!: rename lookup_customer to find_customer

BREAKING CHANGE: Replace lookup_customer in prompts and allowlists with find_customer.
```

After tests pass on `main`, semantic-release reads commits since the last
release, tags the version, publishes to npm and creates a GitHub release.
While the package is below 1.0, `!` or a breaking footer triggers a minor
bump. Other conventional commits, including docs and chores, trigger a patch.
At 1.0, update the rules in [release.config.mjs](../release.config.mjs).

The published package gets its version during CI. Leave the repository
version and historical changelog alone. Only pushes to `main` publish.
Several merges can share a release if main advances before CI finishes.

Configure npm trusted publishing for `VapiAI/mcp-server`, workflow `ci.yml`,
with direct `npm publish` enabled. No npm token or staging approval is needed.
If publication fails after tagging, check npm and the Git tag before retrying.
Semantic-release skips commits already included in a release tag.
