#!/bin/sh
# Real Fern generation for one variant (zip delivery: builds in Fern's cloud, downloads
# <variant>/fern/generated/mcp.zip, deploys nothing). Needs an existing Fern login
# (~/.fern/token) or FERN_TOKEN for an org that can run the MCP generator.
# Usage: scripts/generate.sh <plain|tuned>
set -eu
here=$(cd "$(dirname "$0")/.." && pwd)
v=$1
[ -x "$here/tooling/node_modules/.bin/fern" ] || (cd "$here/tooling" && npm install --no-audit --no-fund --legacy-peer-deps)
[ "$v" = tuned ] && node "$here/scripts/make-tuned-config.mjs" && node "$here/scripts/bundle-custom.mjs"
"$here/scripts/prepare-spec.sh" "$v"
rm -rf "$here/$v/fern/generated" "$here/$v/generated"
# Fern caches a failed build by spec+config and ignores custom-module contents, so a fixed custom
# tool would keep getting the old failure. Versioning by a hash of fern/custom forces a fresh build.
hash=$( (cd "$here/$v/fern" && find custom -type f 2>/dev/null | sort | xargs cat 2>/dev/null) | shasum | cut -c1-10)
(cd "$here/$v" && "$here/tooling/node_modules/.bin/fern" generate --target mcp --no-prompt --log-level debug --version "1.0.0-$hash") > "$here/gen-$v.log" 2>&1 || { grep -E "ERROR|WARN" "$here/gen-$v.log" | grep -v "^\s*at " | cut -c1-600 >&2; exit 1; }
mkdir -p "$here/$v/generated" && unzip -q -o "$here/$v/fern/generated/mcp.zip" -d "$here/$v/generated"
node -e 'const m=require(process.argv[1]);console.log("tools:",require(process.argv[2]).tools.length,"skipped:",JSON.stringify(m.skippedTools??[]))' "$here/$v/generated/metadata.json" "$here/$v/generated/catalog.json"
