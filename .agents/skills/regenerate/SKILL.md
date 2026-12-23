---
name: regenerate
description: Upgrade the published Vapi CLI for Rust MCP v3, detect operation and request schema drift, review routing and identify wrappers. Use for CLI catalog refreshes, not routine API calls.
---

# Regenerate Vapi MCP operations

Work from the repository root. Inspect local changes first. Preserve any pending policy edits.

1. In `experiments/mcp-arch/harness`, check the current pinned `@vapi-ai/cli` and the requested release (default to the npm latest tag). Install the exact new version as a dev dependency with `npm install -D --save-exact @vapi-ai/cli@VERSION`. Keep the lockfile. Use the harness-local executable in `node_modules/.bin` throughout.
2. Run `npm run catalog` to compare against `v3/operations.tsv`. Then run `npm run catalog -- --update`. A nonzero exit for unreviewed rows is expected. Inspect the diff including removals, changed routes and request fingerprints. The fingerprint covers parameters, request body, security and referenced schemas. Check the actual old and new CLI specs for changed behavior, response types, permissions, pricing and deprecations too.
3. Replace each `review` in the last tab-separated column. Classify safe GETs as `read`, ordinary configuration edits as `write`, deletes and simulation cancellations as `write-approved`, paid or externally consequential actions as `act`, and unsupported or unclear operations as `blocked`. Review whether other writes require individual approval. Never expose a DELETE without approval. Check campaign isolation, call disclosure and alternate dialing paths. Keep uploads and binary downloads blocked unless a safe transport exists. Do not infer grants from the command name. For changed access metadata follow [the discovery plan](../../../docs/discovery-plan.md).
4. Prefer the generic CLI adapter. Record whether any action needs an exception for safety, a nonstandard request shape, large output, or a credential boundary. Add a focused wrapper and fixture test if needed and in scope. Otherwise keep that action blocked and explain why. Update the documented CLI version, operation counts, examples and any version-specific diagnostics.
5. Run `npm run catalog` again and confirm a clean second regeneration. From `v3` run `cargo fmt --check`, `cargo clippy --locked --all-targets -- -D warnings` and `cargo test --locked`. From the harness run `npm run smoke`, `npm run typecheck` and `npm test`. Use offline fixtures. A live run, model spend, release or push requires separate authorization.

Report the version delta, operation additions, removals and reclassifications, wrappers, unresolved gates and test results. Do not count unexercised routes as verified.
