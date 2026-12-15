// Snapshot the docs repo's OpenAPI spec and apply its openapi-overrides.yml
// (a deep-merge overlay: descriptions, availability, x-fern-ignore).
// Usage: node scripts/build-spec.mjs [docsApiDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import YAML from 'yaml';

const here = path.dirname(new URL(import.meta.url).pathname);
const docsDir = process.argv[2] ?? path.join(os.homedir(), 'GitHub/docs/fern/apis/api');
const spec = JSON.parse(fs.readFileSync(path.join(docsDir, 'openapi.json'), 'utf8'));
const overlay = YAML.parse(fs.readFileSync(path.join(docsDir, 'openapi-overrides.yml'), 'utf8'));

const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
function merge(target, src) {
  for (const [k, v] of Object.entries(src)) {
    if (isObj(v) && isObj(target[k])) merge(target[k], v);
    else target[k] = v;
  }
}

const stats = { pathOverridesApplied: 0, pathOverridesForAbsentOps: [], schemaOverridesApplied: 0, schemaOverridesForAbsentSchemas: 0 };
for (const [p, ops] of Object.entries(overlay.paths ?? {})) {
  for (const [m, v] of Object.entries(ops ?? {})) {
    // Only overlay operations that exist; the overlay also ignores routes the spec dropped.
    if (!spec.paths[p]?.[m]) { stats.pathOverridesForAbsentOps.push(`${m.toUpperCase()} ${p}`); continue; }
    merge(spec.paths[p][m], v); stats.pathOverridesApplied++;
  }
}
for (const [name, v] of Object.entries(overlay.components?.schemas ?? {})) {
  if (!spec.components.schemas[name]) { stats.schemaOverridesForAbsentSchemas++; continue; }
  merge(spec.components.schemas[name], v); stats.schemaOverridesApplied++;
}
if (overlay.info) merge(spec.info, overlay.info);

fs.mkdirSync(path.join(here, '../spec'), { recursive: true });
fs.writeFileSync(path.join(here, '../spec/openapi.json'), JSON.stringify(spec));
fs.writeFileSync(path.join(here, '../spec/build-stats.json'), JSON.stringify({ source: docsDir, builtAt: new Date().toISOString(), ...stats }, null, 2));
console.log(JSON.stringify(stats, null, 2));
