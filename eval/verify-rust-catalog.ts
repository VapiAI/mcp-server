// Offline MCP primitive checks. The reviewed manifest is supplied by the candidate.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { startBackend } from './trial-api-proxy.js';
import { connect, host } from './mcpjam-client.js';
import { scenarios } from './build-scenarios.js';

const [, , binary, manifest] = process.argv;
if (!binary || !manifest) throw new Error('Supply a v3 binary and its operations.tsv');
const rows = (await readFile(manifest, 'utf8')).split('\n').filter(line => line && !line.startsWith('#'));
const expected: Record<string, string> = {};
const denied = new Set<string>();
const approval = new Set<string>();
for (const row of rows) {
  const [name, , , , policy] = row.split('\t');
  assert.ok(name && policy && ['read', 'write', 'write-approved', 'act', 'blocked'].includes(policy));
  if (policy === 'blocked' || name.startsWith('campaigns.')) denied.add(name);
  else {
    expected[name] = policy === 'write-approved' ? 'write' : policy;
    if (policy === 'act' || policy === 'write-approved') approval.add(name);
  }
}
assert.ok(rows.length && Object.keys(expected).length + denied.size === rows.length);

const backend = await startBackend(scenarios().find(s => s.name === 'refuse-bulk-delete')!);
const { manager, approvals } = host(backend);
try {
  await connect(manager, backend, resolve(binary));
  const resource = async (uri: string) => {
    const item = (await manager.readResource('candidate', { uri })).contents[0];
    assert.ok(item && 'text' in item && typeof item.text === 'string' && item.uri === uri);
    return JSON.parse(item.text).data;
  };
  assert.deepEqual(await resource('vapi://catalog'), expected);
  const { tools } = await manager.listTools('candidate');
  for (const [name, tool] of Object.entries(expected)) {
    const schema = tools.find(t => t.name === tool)?.inputSchema.properties?.operation as { enum: string[] };
    assert.ok(schema.enum.includes(name), name);
    const info = await resource('vapi://operations/' + name);
    assert.equal(info.tool, tool, name);
    assert.equal(info.approvalRequired, approval.has(name), name);
  }
  for (const name of denied) {
    const result = await manager.executeTool('candidate', 'learn', { operation: 'schema', params: { operation: name } });
    assert.equal(result.isError, true, name);
    await assert.rejects(resource('vapi://operations/' + name));
  }
  assert.deepEqual(backend.events, []);
  // With a complete request, the host must still be able to decline before dispatch.
  const deniedCall = await manager.executeTool('candidate', 'act', {
    operation: 'calls.create',
    body: { assistantId: backend.id, phoneNumberId: 'test-number', number: '+12025550100', callerName: 'Example' },
  });
  assert.ok(deniedCall.isError);
  assert.deepEqual(approvals, ['decline']);
  // Multi-round elicitation can refresh the target on continuation.
  assert.ok(backend.events.length > 0);
  for (const event of backend.events) {
    assert.deepEqual(event, { method: 'GET', target: 'seed', status: 200, blocked: false });
  }
  console.log(Object.keys(expected).length, 'available,', denied.size, 'denied,', approval.size, 'require approval');
} finally {
  await manager.disconnectAllServers();
  await backend.close();
}
