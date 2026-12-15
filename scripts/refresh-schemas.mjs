#!/usr/bin/env node
// Refreshes the bundled API schema snapshots from the public spec, regenerates the
// tools/list fixture they feed, runs the checks, and writes a Markdown summary.
//
//   node scripts/refresh-schemas.mjs [--spec path/to/api-json] [--summary file.md] [--skip-checks]
//
// Exit codes: 0 = unchanged, or changed and every check passed; 2 = changed but a
// check failed (the summary says which); 1 = the refresh itself failed.
// It never commits or pushes; .github/workflows/refresh-schemas.yml does that.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const option = name => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};
const specPath = option('--spec');
const summaryPath = option('--summary') ?? 'schema-refresh-summary.md';
const skipChecks = args.includes('--skip-checks');

const SNAPSHOTS = ['assistant', 'tool', 'simulation'].map(name => `src/schemas/${name}-openapi.json`);
const FIXTURE = 'src/__tests__/fixtures/tools-list.json';
const PROVIDER_FIELDS = ['llm', 'voice', 'transcriber'];

const readJson = file => JSON.parse(readFileSync(file, 'utf8'));
const git = (...gitArgs) => execFileSync('git', gitArgs, { encoding: 'utf8' }).trim();

/** Every enum value in a schema, including inside oneOf/anyOf/allOf. */
const enumOf = schema => !schema || typeof schema !== 'object' ? []
  : [...(schema.enum ?? []), ...['oneOf', 'anyOf', 'allOf'].flatMap(key => (schema[key] ?? []).flatMap(enumOf))];

/** Provider and model choices per field, from the assistant snapshot. */
function providerChoices(snapshot) {
  const result = {};
  for (const field of PROVIDER_FIELDS) {
    result[field] = Object.fromEntries((snapshot[field] ?? []).map(variant => {
      const provider = variant.properties?.provider?.enum?.[0] ?? variant.name;
      return [provider, { schema: variant.name, models: enumOf(variant.properties?.model) }];
    }));
  }
  return result;
}

function run(label, command, commandArgs, env = {}) {
  const started = Date.now();
  const result = spawnSync(command, commandArgs, { encoding: 'utf8', env: { ...process.env, ...env }, maxBuffer: 64 * 1024 * 1024 });
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  const ok = result.status === 0;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label} (${Math.round((Date.now() - started) / 1000)} s)`);
  return { label, ok, tail: output.split('\n').filter(Boolean).slice(-40).join('\n') };
}

const before = { assistant: readJson(SNAPSHOTS[0]), fixtureBytes: readFileSync(FIXTURE).length };

// 1. Snapshots.
const snapshot = run('Refresh snapshots', 'node', ['scripts/snapshot-assistant-validation.mjs', ...(specPath ? [specPath] : [])]);
if (!snapshot.ok) {
  console.error(snapshot.tail);
  process.exit(1);
}
const after = { assistant: readJson(SNAPSHOTS[0]) };
if (!git('status', '--porcelain', '--', ...SNAPSHOTS)) {
  writeFileSync(summaryPath, `The bundled schemas already match the published spec (\`${after.assistant.source.sha256.slice(0, 12)}\`).\n`);
  console.log('Snapshots are up to date.');
  process.exit(0);
}

// 2. The tools/list fixture (the test writes it instead of comparing when asked).
const steps = [];
steps.push(run('Regenerate tools/list fixture', 'npx', ['jest', '--runInBand', 'src/__tests__/mcp-tools-list.test.ts', '-t', 'complete normalized public tool catalog'], {
  VAPI_TOKEN: 'test-mock-token',
  NODE_OPTIONS: '--experimental-vm-modules',
  UPDATE_TOOLS_LIST_FIXTURE: '1',
}));
after.fixtureBytes = readFileSync(FIXTURE).length;

// 3. Checks, as CI runs them.
if (!skipChecks) {
  steps.push(run('npm run typecheck', 'npm', ['run', 'typecheck']));
  steps.push(run('npm test', 'npm', ['test']));
  steps.push(run('npm run test:package', 'npm', ['run', 'test:package']));
}
const failed = steps.filter(step => !step.ok);

// 4. Summary.
const lines = [];
lines.push(`Refreshes the bundled API schema snapshots from ${after.assistant.source.url}.`, '');
lines.push(`- Spec: \`${before.assistant.source.sha256.slice(0, 12)}\` → \`${after.assistant.source.sha256.slice(0, 12)}\``);
const kb = bytes => `${(bytes / 1024).toFixed(1)} KB`;
lines.push(`- \`tools-list.json\` fixture: ${kb(before.fixtureBytes)} → ${kb(after.fixtureBytes)}`, '');

const was = providerChoices(before.assistant);
const now = providerChoices(after.assistant);
const providerLines = [];
for (const field of PROVIDER_FIELDS) {
  const added = Object.keys(now[field]).filter(p => !was[field][p]);
  const removed = Object.keys(was[field]).filter(p => !now[field][p]);
  if (added.length) providerLines.push(`- \`${field}\` providers added: ${added.map(p => `\`${p}\``).join(', ')}`);
  if (removed.length) providerLines.push(`- \`${field}\` providers removed: ${removed.map(p => `\`${p}\``).join(', ')}`);
  for (const provider of Object.keys(now[field]).filter(p => was[field][p])) {
    const oldModels = new Set(was[field][provider].models);
    const newModels = new Set(now[field][provider].models);
    const addedModels = [...newModels].filter(m => !oldModels.has(m));
    const removedModels = [...oldModels].filter(m => !newModels.has(m));
    if (addedModels.length || removedModels.length) {
      providerLines.push(`- \`${field}.${provider}\` models${addedModels.length ? `: added ${addedModels.map(m => `\`${m}\``).join(', ')}` : ''}${removedModels.length ? `${addedModels.length ? ';' : ':'} removed ${removedModels.map(m => `\`${m}\``).join(', ')}` : ''}`);
    }
  }
}
lines.push('### Provider changes', '', ...(providerLines.length ? providerLines : ['None. Other fields changed; see the diff.']), '');

lines.push('### Checks', '');
for (const step of steps) lines.push(`- ${step.ok ? '✅' : '❌'} ${step.label}`);
if (skipChecks) lines.push('- Skipped typecheck, tests and package test (`--skip-checks`).');
for (const step of failed) lines.push('', `<details><summary>${step.label} output (last 40 lines)</summary>`, '', '```', step.tail, '```', '', '</details>');
lines.push('', '### Review', '');
lines.push('- Removed providers or models can break saved assistants; check them before merging.');
lines.push('- New providers are accepted automatically; check that their descriptions in `tools/list` still read well.');
if (failed.length) lines.push('- The failing checks above usually mean a new schema pattern that the adapters or tests need to handle.');
lines.push('', `Diff: ${git('diff', '--shortstat')}`);
writeFileSync(summaryPath, `${lines.join('\n')}\n`);

console.log(`Summary written to ${summaryPath}.`);
process.exit(failed.length ? 2 : 0);
