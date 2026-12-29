// Run in a fresh process. All upstream traffic including JWKS is synthetic.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';

const root = resolve('generated/project/dist');
const endpoint = 'https://mcp.example.test/mcp';
const issuer = 'https://issuer.example.test';
const api = 'https://api.example.test';
const { privateKey, publicKey } = await generateKeyPair('RS256');
const jwk = { ...await exportJWK(publicKey), kid: 'local', alg: 'RS256', use: 'sig' };
function token(roles, options = {}) {
  return new SignJWT({ roles, scope: 'mcp', sub: 'test', aud: endpoint, iss: issuer, ...options })
    .setProtectedHeader({ alg: 'RS256', kid: 'local' }).setExpirationTime('5m').sign(privateKey);
}

const seen = [];
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  if (request.url === issuer + '/jwks') return Response.json({ keys: [jwk] });
  seen.push({ url: request.url, method: request.method, auth: request.headers.get('authorization') });
  return Response.json({ id, model: { maxTokens: 455, messages: [{ role: 'system', content: 'x'.repeat(8000) }] } });
};
const id = '00000000-0000-4000-8000-000000000001';
for (const key of Object.keys(process.env)) if (key.startsWith('MCP_AUTH_')) delete process.env[key];
Object.assign(process.env, { BASE_URL: api, BEARER: 'synthetic-upstream' });
const { default: worker } = await import(pathToFileURL(resolve(root, 'worker.js')));
async function rpc(bearer, name, args = {}) {
  const response = await worker.fetch(new Request(endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/json', accept: 'application/json, text/event-stream',
      ...(bearer && { authorization: 'Bearer ' + bearer }),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: name ? 'tools/call' : 'tools/list',
      params: name ? { name, arguments: args } : {} }),
  }));
  const raw = await response.text();
  const json = response.ok ? JSON.parse(raw.startsWith('{') ? raw : raw.match(/^data: (.*)$/m)[1]) : {};
  return { status: response.status, ...json };
}
const baseline = await rpc();
assert.equal(baseline.status, 200);
const names = baseline.result.tools.map(t => t.name);
assert.equal(names.length, 22);
assert.ok(names.includes('assistants') && names.includes('update_resource'));
console.log('Header mode tools', names.length);

// Restrict every tool, including newly generated ones, before enabling reader access.
const rules = Object.fromEntries(names.map(name => [name, ['admin']]));
rules.assistants = { argument: 'action', roles: { get: ['reader', 'admin'], list: ['reader', 'admin'] }, default: ['admin'] };
rules.read_fields = { argument: 'resource', roles: { assistant: ['reader', 'admin'] }, default: ['admin'] };
Object.assign(process.env, {
  MCP_AUTH_MODE: 'oauth', MCP_PUBLIC_URL: endpoint, MCP_AUTH_ISSUER: issuer,
  MCP_AUTH_JWKS_URI: issuer + '/jwks', MCP_AUTH_SCOPES: 'mcp',
  MCP_AUTH_TOOL_ROLES: JSON.stringify(rules), MCP_AUTH_UPSTREAM: 'stored',
});
const metadata = await worker.fetch(new Request('https://mcp.example.test/.well-known/oauth-protected-resource/mcp'));
assert.equal((await metadata.json()).resource, endpoint);
assert.equal((await rpc()).status, 401);
assert.equal((await rpc(await token(['reader'], { aud: api }))).status, 401);
assert.equal((await rpc(await token(['admin'], { scope: 'other' }))).status, 403);
const reader = await token(['reader']);
const admin = await token(['admin']);
const list = async bearer => (await rpc(bearer)).result.tools.map(t => t.name).sort();
assert.deepEqual(await list(reader), ['assistants', 'read_fields']);
assert.deepEqual(await list(admin), names.sort());
assert.equal((await rpc(reader, 'update_resource', { resource: 'assistant', id, merge: { name: 'new' } })).error.code, -32001);
assert.equal((await rpc(reader, 'assistants', { action: 'delete', id })).error.code, -32001);
assert.equal((await rpc(reader, 'read_fields', { resource: 'tool', id })).error.code, -32001);
assert.equal(seen.length, 0);
const read = await rpc(reader, 'assistants', { action: 'get', id });
assert.ok(read.result && !read.result.isError);
assert.deepEqual(seen, [{ url: api + '/assistant/' + id, method: 'GET', auth: 'Bearer synthetic-upstream' }]);
console.log('OAuth metadata, audience, scope, role filtering, denied calls and upstream identity passed');
console.log('Default GET response bytes', Buffer.byteLength(JSON.stringify(read.result)));

assert.ok(Buffer.byteLength(JSON.stringify(read.result)) < 2000);
const field = 'model.messages[role=system].content';
const full = await rpc(reader, 'read_fields', { resource: 'assistant', id, fields: [field] });
assert.equal(JSON.parse(full.result.content[0].text)[field], 'x'.repeat(8000));
assert.deepEqual(seen[1], seen[0]);
console.log('Full prompt recovered through read_fields');
