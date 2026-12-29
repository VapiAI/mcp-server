---
name: regenerate
description: Upgrade the published Vapi CLI for Rust MCP v3, detect operation and request schema drift, review routing and identify wrappers. Use for CLI catalog refreshes, not routine API calls.
---

# Regenerate Vapi MCP operations

Work from the repository root. Inspect local changes first. Preserve any pending policy edits.

1. Compare the version pinned in the Rust CI job with the requested release (default to the npm latest tag). Install the exact release in an isolated directory and put its `node_modules/.bin` first on PATH. Update the CI pin when adopting it.
2. Run `node v3/regenerate.mjs` to compare against `v3/operations.tsv`. Then run `node v3/regenerate.mjs --update`. The generator uses `vapi --alpha --spec` and `vapi --alpha --schema` to review the inclusive catalog. For `x-fern-availability: alpha` rows, `alpha` and the OpenAPI `operationId` appear before the policy. A change to availability or the ID requires a fresh policy review. The generator stops if an alpha operation lacks a valid, unique ID. A nonzero exit for unreviewed rows is expected. Inspect the diff including removals, changed routes and request fingerprints. The fingerprint covers parameters, request body, security and referenced schemas. Check the actual old and new CLI specs for changed behavior, response types, permissions, pricing and deprecations too.
3. Replace each `review` in the last tab-separated column. Classify safe GETs as `read`, ordinary configuration edits as `write`, deletes and simulation cancellations as `write-approved`, paid or externally consequential actions as `act`, and unsupported or unclear operations as `blocked`. Review whether other writes require individual approval. Never expose a DELETE without approval. Check campaign isolation, call disclosure and alternate dialing paths. Keep uploads and binary downloads blocked unless a safe transport exists. Do not infer grants from the command name. For changed access metadata follow [the discovery plan](../../../docs/discovery-plan.md).
4. Prefer the generic CLI adapter. Record whether any action needs an exception for safety, a nonstandard request shape, large output, or a credential boundary. Add a focused wrapper and fixture test if needed and in scope. Otherwise keep that action blocked and explain why. Update the documented CLI version, operation counts, examples and any version-specific diagnostics.
5. Run `node v3/regenerate.mjs` again and confirm a clean second regeneration. From `v3` run `cargo fmt --check`, `cargo clippy --locked --all-targets -- -D warnings` and `cargo test --locked`. Build with `cargo build --locked`, then run `node --import tsx --test v3/test/*.integration.ts` from the repository root after `npm ci --ignore-scripts`. Use offline fixtures. A live run, model spend, release or push requires separate authorization.

Report the version delta, operation additions, removals and reclassifications, wrappers, unresolved gates and test results. Do not count unexercised routes as verified.
