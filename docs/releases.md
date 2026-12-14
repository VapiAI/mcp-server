# Releasing the package

Each successful push to `main` publishes one stable version, including docs
and maintenance changes. Merge PRs individually for one version per PR.
A batch push produces a single release with the highest applicable bump.
PR checks, other branches and manual workflow dispatches never publish.

## Writing the merge message

Use a Conventional Commit PR title. GitHub or Graphite must preserve that
title as the first line of the final squash or merge commit. Keep migration
instructions in its body. CI checks the PR title, but the release reads
first-parent commits on main, so check the final message before merging.
An optional prefix like `[AX-103] ` is accepted.

```text
feat(tools)!: rename lookup_customer to find_customer

BREAKING CHANGE: Replace lookup_customer in prompts and allowlists with find_customer.
```

Use the `tools` scope for tool contracts. Other scopes go under package
changes. Either `!` or a `BREAKING CHANGE:` footer marks a breaking change.
Always describe the migration. Before 1.0, breaking changes bump minor and
everything else bumps patch. From 1.0, breaking changes bump major and
`feat` bumps minor. All remaining changes bump patch, including legacy titles.

## Publisher setup and recovery

Before merging the workflow, verify that npm lists GitHub Actions,
`VapiAI/mcp-server`, workflow `ci.yml`, with **npm publish** allowed for
`@vapi-ai/mcp-server`. Check with `npm trust list @vapi-ai/mcp-server`
when authenticated. Stage-only permission cannot publish directly.
GitHub Actions needs permission to create tags and releases.
Keep the v0.5.0 tag and full Git history for the handoff.

CI queues pushes, runs tests, and uses semantic-release's commit analyzer
to determine the bump since the last reachable stable tag. CI updates the
package and lockfile versions and rebuilds the packaged changelog from the
tag ranges before the consumer smoke test. The repository retains the
original baseline files. Use GitHub Releases or the npm tarball for current
release notes. Do not open a version PR or push stable tags manually.

The tag job reserves the tested SHA. A separate job downloads the tarball
and publishes with npm trusted publishing and provenance. GitHub release
notes follow publication. Existing alpha and beta tag pushes still require
a matching prerelease version in package.json and use their own dist-tags.

If publication fails, rerun the failed jobs on the original push. The next
release waits for the preceding tag to exist on npm. If the artifact has
expired, rerun the full workflow on that SHA. A conflicting tag or different
npm tarball integrity stops publication. Investigate before retrying and
never move a release tag. Rerun any later blocked pushes in order.

## Local preview

Use Node 26.13 or newer for release tooling. From a full checkout run

```sh
npm ci --prefix .github/release --ignore-scripts
node --test .github/release/plan.test.mjs
node .github/release/plan.mjs
```

The preview prints notes without creating tags or publishing. At an
already tagged release it reconstructs that version for retry.
