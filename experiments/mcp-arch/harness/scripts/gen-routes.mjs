// Regenerates src/fixture/routes.json (method, path template, operationId) from the docs repo spec.
// Usage: node scripts/gen-routes.mjs [path/to/openapi.json]
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const specPath = process.argv[2] ?? process.env.VAPI_OPENAPI_PATH ?? path.join(os.homedir(), 'GitHub/docs/fern/apis/api/openapi.json');
const raw = readFileSync(specPath);
const spec = JSON.parse(raw.toString('utf8'));
const routes = [];
for (const [template, ops] of Object.entries(spec.paths)) {
  for (const [method, op] of Object.entries(ops)) {
    if (!['get', 'post', 'patch', 'put', 'delete'].includes(method)) continue;
    routes.push({ method: method.toUpperCase(), template, operationId: op.operationId ?? null });
  }
}
routes.sort((a, b) => a.template.localeCompare(b.template) || a.method.localeCompare(b.method));
const S = spec.components.schemas;
const providersOf = (prop) => [...new Set(S.Assistant.properties[prop].oneOf.map((x) => S[x.$ref.split('/').pop()].properties.provider.enum).flat())].sort();
const enums = {
  voiceProviders: providersOf('voice'),
  modelProviders: providersOf('model'),
  transcriberProviders: providersOf('transcriber'),
  endedReasons: S.Call.properties.endedReason.enum,
};
const out = { source: 'docs repo fern/apis/api/openapi.json', sha256: createHash('sha256').update(raw).digest('hex'), operations: routes.length, enums, routes };
writeFileSync(new URL('../src/fixture/routes.json', import.meta.url), `${JSON.stringify(out, null, 1)}\n`);
console.log(`wrote ${routes.length} routes`);
