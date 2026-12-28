// Starts verify/mock-upstream.mjs and one Fern variant (via launch.mjs, stdio), lists tools,
// and optionally runs tool calls given as JSON on the command line. Prints the mock's request log.
//   node verify/smoke.mjs <variant> [--calls calls.json] [--dump tools.json]
// calls.json: [{ "name": "tool", "arguments": {...} }, ...]; "$assistantId", "$toolId", "$callId"
// inside argument strings are replaced with the seeded ids.
import { Client } from '../tooling/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js';
import { StdioClientTransport } from '../tooling/node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const variant = process.argv[2];
const opt = name => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const token = 'fake-test-token';

const mock = spawn(process.execPath, [path.join(here, 'mock-upstream.mjs'), '0'], { env: { ...process.env, MOCK_TOKEN: token } });
const seed = await new Promise((res, rej) => {
  mock.stdout.once('data', d => res(JSON.parse(String(d))));
  mock.once('exit', c => rej(new Error(`mock exited ${c}`)));
});

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [path.join(here, '..', 'launch.mjs'), variant],
  env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'production', VAPI_BASE_URL: seed.url, VAPI_TOKEN: token },
  stderr: 'inherit',
});
const client = new Client({ name: 'fern-smoke', version: '0.0.0' });
const t0 = Date.now();
await client.connect(transport);
const init = { instructions: client.getInstructions() ?? '' };
const { tools } = await client.listTools();
const listJson = JSON.stringify({ tools });
const summary = {
  variant,
  connectMs: Date.now() - t0,
  toolCount: tools.length,
  toolsListBytes: Buffer.byteLength(listJson),
  toolsListApproxTokens: Math.round(listJson.length / 4),
  instructionsChars: init.instructions.length,
  annotated: tools.filter(t => t.annotations).length,
  readOnlyHint: tools.filter(t => t.annotations?.readOnlyHint).length,
  destructiveHint: tools.filter(t => t.annotations?.destructiveHint).length,
  withOutputSchema: tools.filter(t => t.outputSchema).length,
  abridged: tools.filter(t => t._meta?.['fern/inputSchemaAbridged']).length,
  largestTools: tools.map(t => [t.name, JSON.stringify(t).length]).sort((a, b) => b[1] - a[1]).slice(0, 5),
};
console.log(JSON.stringify(summary, null, 2));
if (opt('--dump')) fs.writeFileSync(opt('--dump'), JSON.stringify({ instructions: init.instructions, tools }, null, 2));

const callsFile = opt('--calls');
if (callsFile) {
  const subst = v => JSON.parse(JSON.stringify(v).replaceAll('$assistantId', seed.assistantId).replaceAll('$toolId', seed.toolId).replaceAll('$callId', seed.callId).replaceAll('$squadId', seed.squadId));
  for (const call of JSON.parse(fs.readFileSync(callsFile, 'utf8'))) {
    const res = await client.callTool({ name: call.name, arguments: subst(call.arguments ?? {}) });
    const text = (res.content ?? []).map(c => c.text ?? '').join('\n');
    console.log(`\n### ${call.name} isError=${!!res.isError} bytes=${text.length}`);
    console.log(text.length > (call.show ?? 1500) ? text.slice(0, call.show ?? 1500) + ' …' : text);
  }
}
const log = await (await fetch(`${seed.url}/__log`)).json();
console.log('\n### upstream request log');
for (const r of log) console.log(r.method, r.path + (r.query ?? ''), r.auth === `Bearer ${token}` ? 'auth=ok' : `auth=${r.auth}`, r.body ? JSON.stringify(r.body).slice(0, 300) : '');
if (process.argv.includes('--state')) {
  const a = await (await fetch(`${seed.url}/assistant/${seed.assistantId}`, { headers: { authorization: `Bearer ${token}` } })).json();
  const sys = a.model?.messages?.[0]?.content ?? '';
  console.log('\n### final assistant state', JSON.stringify({ ...a, model: { ...a.model, messages: [{ role: 'system', contentChars: sys.length, head: sys.slice(0, 80), tail: sys.slice(-120) }] } }, null, 1));
}
await client.close();
mock.kill();
