// Fern bundles each registered custom-tool module on its own and cannot resolve relative imports
// ("Could not resolve ../lib/vapi.js"), so tuned/custom-src/tools/*.ts are written to
// tuned/fern/custom/tools/*.ts with tuned/custom-src/lib/vapi.ts inlined. Edit custom-src only.
import fs from 'node:fs';
import path from 'node:path';
const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'tuned');
const lib = fs.readFileSync(path.join(root, 'custom-src/lib/vapi.ts'), 'utf8')
  .replace(/^import type .*\n/m, '')
  .replace(/^export (?=(const|function|async function|type) )/gm, '');
fs.mkdirSync(path.join(root, 'fern/custom/tools'), { recursive: true });
for (const f of fs.readdirSync(path.join(root, 'custom-src/tools'))) {
  const src = fs.readFileSync(path.join(root, 'custom-src/tools', f), 'utf8');
  const out = src.replace(/^import \{[^}]*\} from "\.\.\/lib\/vapi\.js";\n/m,
    `// ---- inlined from custom-src/lib/vapi.ts by scripts/bundle-custom.mjs ----\n${lib}// ---- end inlined ----\n`);
  if (out === src) throw new Error(`${f}: lib import not found`);
  fs.writeFileSync(path.join(root, 'fern/custom/tools', f), `// GENERATED from tuned/custom-src/tools/${f} by scripts/bundle-custom.mjs - edit the source.\n${out}`);
}
fs.copyFileSync(path.join(root, 'custom-src/hooks.ts'), path.join(root, 'fern/custom/hooks.ts'));
console.error('bundled custom tools');
