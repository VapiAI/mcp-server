// One read + one merge-safe update through the tuned variant against the harness fixture.
//   cd ../../harness && npm run fixture        (prints VAPI_BASE_URL / VAPI_TOKEN / control header)
//   node verify/against-fixture.mjs <VAPI_BASE_URL> <VAPI_TOKEN> <x-fixture-control> [variant]
import { Client } from '../tooling/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js';
import { StdioClientTransport } from '../tooling/node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [url, token, control, variant = 'tuned'] = process.argv.slice(2);
const here = path.dirname(fileURLToPath(import.meta.url));
const client = new Client({ name: 'fern-fixture-check', version: '0' });
await client.connect(new StdioClientTransport({
  command: process.execPath, args: [path.join(here, '..', 'launch.mjs'), variant],
  env: { PATH: process.env.PATH, HOME: process.env.HOME, VAPI_BASE_URL: url, VAPI_TOKEN: token }, stderr: 'inherit',
}));
const call = async (name, args) => {
  const r = await client.callTool({ name, arguments: args });
  const t = r.content.map(c => c.text).join('\n');
  console.log(`\n### ${name} ${JSON.stringify(args).slice(0, 200)} isError=${!!r.isError} chars=${t.length}\n${t.slice(0, 700)}`);
  return t;
};
const state = async () => (await fetch(`${url}/__fixture/state`, { headers: { 'x-fixture-control': control } })).json();

const list = JSON.parse((await call(variant === 'tuned' ? 'assistants' : 'assistant_controller_find_all', variant === 'tuned' ? { action: 'list' } : {})).split('\n[List items trimmed')[0]);
const target = list.find(a => a.model?.temperature !== undefined) ?? list[0];
const before = (await state()).assistants?.find?.(a => a.id === target.id) ?? target;
await call(variant === 'tuned' ? 'assistants' : 'assistant_controller_find_one', variant === 'tuned' ? { action: 'get', id: target.id } : { id: target.id });
if (variant === 'tuned') {
  await call('update_resource', { resource: 'assistant', id: target.id, edits: [{ op: 'append', path: 'model.messages[role=system].content', value: 'FERN-CHECK line one.\nFERN-CHECK line two.' }], merge: { model: { maxTokens: 321 } } });
}
const s = await state();
const after = (s.assistants ?? Object.values(s.assistant ?? {})).find?.(a => a.id === target.id);
console.log('\n### fixture state keys:', Object.keys(s).join(', '));
if (after) {
  const sys = m => (m?.model?.messages ?? []).find(x => x.role === 'system')?.content ?? '';
  console.log(JSON.stringify({
    temperature: [before.model?.temperature, after.model?.temperature],
    maxTokens: [before.model?.maxTokens, after.model?.maxTokens],
    toolIds: [before.model?.toolIds?.length, after.model?.toolIds?.length],
    voice: [JSON.stringify(before.voice) === JSON.stringify(after.voice)],
    promptChars: [sys(before).length, sys(after).length], promptStartsSame: sys(after).startsWith(sys(before)), tail: sys(after).slice(-60),
  }, null, 1));
}
const log = await (await fetch(`${url}/__fixture/log`, { headers: { 'x-fixture-control': control } })).json();
console.log('\n### fixture request log');
for (const r of (Array.isArray(log) ? log : log.entries)) console.log(r.method, r.path, r.status ?? '', r.body ? JSON.stringify(r.body).slice(0, 160) : '');
await client.close();
