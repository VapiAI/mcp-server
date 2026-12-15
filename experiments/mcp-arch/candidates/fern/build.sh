#!/bin/sh
# Build the generated stdio server(s): unzip Fern's output if needed, then `npm install && tsc`
# in <variant>/generated/project (the project's own `npm run setup`). Idempotent.
# Usage: sh build.sh [variant ...]   (default: plain tuned)
set -eu
here=$(cd "$(dirname "$0")" && pwd)
[ $# -gt 0 ] || set -- plain tuned
for v in "$@"; do
  dir=$here/$v/generated
  if [ ! -d "$dir/project" ]; then
    [ -f "$here/$v/fern/generated/mcp.zip" ] || { echo "no Fern output for $v; run scripts/generate.sh $v" >&2; exit 1; }
    mkdir -p "$dir" && unzip -q -o "$here/$v/fern/generated/mcp.zip" -d "$dir"
  fi
  if [ ! -f "$dir/project/dist/index.js" ] || [ -n "$(find "$dir/project/src" -newer "$dir/project/dist/index.js" -print -quit)" ]; then
    # Fern defect (fern-api 5.242.0): custom tools and hooks keep their type-only imports from
    # @fern-api/mcp-tooling, but the generated package.json does not list it, so `tsc` fails.
    # Installing the types package (not saved) lets the project build unmodified.
    extra=""
    grep -rqs "@fern-api/mcp-tooling" "$dir/project/src" && extra="@fern-api/mcp-tooling@0.0.2"
    (cd "$dir/project" && npm install --no-audit --no-fund --loglevel=error --legacy-peer-deps && { [ -z "$extra" ] || npm install --no-save --no-audit --no-fund --loglevel=error --legacy-peer-deps $extra; } && npm run build --silent)
  fi
  echo "built $v -> $dir/project/dist/index.js"
done
