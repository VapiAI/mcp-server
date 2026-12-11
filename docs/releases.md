# Package releases

## Commit messages

Release planning reads Git history on main. Put the Conventional Commit header
in the PR title. A leading ticket in brackets is supported. For example:

```
[AX-92] feat: do something new
[AX-92] fix(tools): accept empty filters in list_calls
[AX-92] feat(tools)!: replace toolId with id in update_tool

BREAKING CHANGE: Update saved calls to pass id wherever they passed toolId.
```

Use the `tools` scope for tool and parameter changes. Say what was added,
changed, deprecated or removed. Use `!` or a `BREAKING CHANGE:` footer for
breaking changes. Describe the migration in the footer, or in the subject
when using `!` alone. The generated release notes copy this wording.

Prefer squash merge. Check the **final squash commit title and body** in the
merge dialog. GitHub's settings can use a lone commit's title and populate
the body with commit messages. Copy the PR title and migration footer into
the final message. When retaining individual commits through merge or rebase,
apply the convention to those commits and leave the merge wrapper unclassified.

| Changes since the stable tag | Below 1.0 | From 1.0 |
| --- | --- | --- |
| Breaking change of any type | Minor | Major |
| Nonbreaking feat | Patch | Minor |
| fix or perf | Patch | Patch |
| Only docs, ci, chore, tests, or unclassified messages | No release | No release |

## Handoff and operation

Finish the existing 0.5.0 release through its current process and verify its
npm publication. Preserve its tag on the released main commit. Land AX-98's
CHANGELOG.md, package inclusion, and reviewed tool history before the first
automated release. Record 0.5.0's tool changes during that handoff. The
planner waits for a reachable v0.5.0 and reads only later commits. Existing
tags and earlier gaps in the tag history need no edits.

Allow GitHub Actions to create pull requests in repository settings. On each
push to main, Prepare release PR maintains one branch containing the version,
lockfile and changelog. Review its migration instructions and keep the PR
current with main before merging. To correct a published-to-main commit
description, add a qualifying clarification to main before release. Run
`node scripts/plan-release.mjs` in a full checkout with tags for a read-only
preview. Run `node --test scripts/plan-release.test.mjs` for isolated examples.
The prepare workflow also supports manual dispatch on main.

On merge, ci.yml compares stable release metadata with the plan at the
commit's first parent, compiles, tests, and checks the packed consumer.
Only a validated version bump can create a tag on main. The tag job creates
the ref at the tested SHA. An existing tag on another SHA skips publication.
The same run builds that SHA and passes one tarball to the isolated OIDC
publisher. Stable releases use latest. Manual version tags and alpha/beta
channels remain available. Protect release tags against edits and deletion.

For a failed release, rerun the original CI run at the release commit (or
dispatch CI on its matching tag). An existing registry version must match
the tarball integrity. If main advances while a version awaits tagging, rerun
Prepare release PR after the tag exists. If Actions requires approval for a
bot-created PR's checks, approve them before merging. Confirm npm's trusted
publisher for @vapi-ai/mcp-server names VapiAI/mcp-server and ci.yml, with
direct publish enabled and no environment name. Verify the published version,
integrity and distribution tag in npm after the first live release.
