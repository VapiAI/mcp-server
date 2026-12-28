# Releasing the package

Use a Conventional Commit title, optionally prefixed with a Linear issue.
When squashing, replace GitHub's suggested commit title with the PR title
and copy any breaking footer from the PR description. GitHub's `(#123)`
suffix is fine. For merge or rebase, put both in one commit that lands on
`main`. A title in a merge commit's body alone won't trigger a release.

```text
[AX-123] feat(tools)!: rename lookup_customer to find_customer

BREAKING CHANGE: Replace lookup_customer in prompts and allowlists with find_customer.
```

Before tagging, CI checks the actual unreleased messages against their merged
PRs. If the title or a `BREAKING CHANGE:` or `BREAKING-CHANGE:` line was lost,
add a corrective commit with the exact original PR title followed by
` (#123)` (use the original PR number) and the missing footer. Preserve that
commit when merging the correction so the next run can release both.

If the merged PR title itself was nonconventional, first edit it on GitHub
to follow the format above. Use that corrected title and the original PR
number for the corrective commit. For multiple corrections, keep one commit
per original PR and a separate commit matching the correction PR's own
title. Use a merge commit so the individual headers survive.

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
