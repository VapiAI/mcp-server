#!/usr/bin/env bash
# Restore the public API inputs and synthetic fixtures from the benchmark.
set -euo pipefail
cd "$(dirname "$0")"
base=1aae747f9d75d660283c3d6f5f698630ce02745e
if ! git cat-file -e "$base^{commit}" 2>/dev/null; then
  echo 'Fetch the snapshot with git fetch origin refs/pull/114/head' >&2
  exit 1
fi
mkdir -p snapshot
git -C "$(git rev-parse --show-toplevel)" archive "$base:experiments/mcp-arch/candidates/fern" spec verify/mock-upstream.mjs verify/calls-tuned.json |
  tar -x -C snapshot
cp snapshot/spec/{openapi.json,openapi-overrides.yml} fern/
# This version of the generator accepts one overlay per spec.
{
  cat snapshot/spec/openapi-parameter-descriptions-overlay.yml
  for file in snapshot/spec/mcp-build-fixes-overlay.yml snapshot/spec/mcp-shrink-overlay.yml dispatch.yml; do
    echo
    sed -n '/^actions:/,$p' "$file" | sed 1d
  done
} > fern/overlay.yml
node bundle-custom.mjs
