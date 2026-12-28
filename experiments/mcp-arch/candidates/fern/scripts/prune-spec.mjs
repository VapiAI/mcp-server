// Diagnostic: keep only paths matching a regex and the component schemas they reach.
// Usage: node prune-spec.mjs <in.json> <out.json> '<path regex>' [--stats]
import fs from 'node:fs';
const [inp, out, re] = process.argv.slice(2);
const spec = JSON.parse(fs.readFileSync(inp, 'utf8'));
const rx = new RegExp(re);
const paths = Object.fromEntries(Object.entries(spec.paths).filter(([p]) => rx.test(p)));
const seen = new Set();
const queue = [paths];
while (queue.length) {
  const node = queue.pop();
  if (!node || typeof node !== 'object') continue;
  for (const [k, v] of Object.entries(node)) {
    if (k === '$ref' && typeof v === 'string' && v.startsWith('#/components/schemas/')) {
      const name = v.slice('#/components/schemas/'.length);
      if (!seen.has(name)) { seen.add(name); queue.push(spec.components.schemas[name]); }
    } else if (v && typeof v === 'object') queue.push(v);
  }
}
const schemas = Object.fromEntries([...seen].sort().map(n => [n, spec.components.schemas[n]]));
// MCP generator requirement: arrays need items.
(function fix(o) { if (o && typeof o === 'object') { if (o.type === 'array' && !('items' in o)) o.items = {}; for (const v of Object.values(o)) fix(v); } })({ paths, schemas });
const result = { ...spec, paths, components: { ...spec.components, schemas } };
fs.writeFileSync(out, JSON.stringify(result, null, 1));
console.error(`paths=${Object.keys(paths).length} schemas=${seen.size}/${Object.keys(spec.components.schemas).length} bytes=${JSON.stringify(result).length}`);
