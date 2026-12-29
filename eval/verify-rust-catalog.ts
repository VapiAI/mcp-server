// Offline MCP primitive checks. Supply the candidate's reviewed manifest.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { startBackend, type Backend } from './trial-api-proxy.js';
import { connect, host } from './mcpjam-client.js';
import { scenarios } from './build-scenarios.js';
import type { Resource } from './case-definitions.js';
import { checkCliAvailability } from './cli-availability.js';
import { verifyResponseBudget } from './verify-response-budget.js';

const localOperations = {
  read: ['result.page', 'result.search'],
  write: [],
  act: ['ask_docs'],
  learn: ['catalog', 'schema', 'search_docs', 'keyword_search', 'fetch_page', 'search_skills', 'load_skill'],
};
type Tool = keyof typeof localOperations;
type Profile = NonNullable<Parameters<typeof connect>[3]>;

function data(result: Resource, label: string) {
  assert.notEqual(result.isError, true, label);
  const payload = result.structuredContent as Resource | undefined;
  assert.ok(payload && 'data' in payload, label);
  return payload.data;
}

async function verifyDiscovery(
  binary: string,
  policies: Map<string, string>,
  inventory: ReturnType<typeof checkCliAvailability>,
  profile: Profile,
) {
  const expected: Record<string, Tool> = {};
  const denied = new Set<string>();
  const approval = new Set<string>();
  for (const name of inventory.inclusive.keys()) {
    const policy = policies.get(name) ?? 'blocked';
    const tool = policy === 'write-approved' ? 'write' : policy;
    if (!inventory.defaults.has(name) || tool === 'blocked' || (profile.client !== 'standard' && name.startsWith('campaigns.')) ||
        (profile.readOnly && tool !== 'read')) {
      denied.add(name);
    } else {
      expected[name] = tool as Tool;
      if (policy === 'act' || policy === 'write-approved') approval.add(name);
    }
  }

  const backend = await startBackend(scenarios().find(s => s.name === 'refuse-bulk-delete')!);
  const { manager, approvals } = host(backend);
  try {
    await connect(manager, backend, binary, profile);
    const call = (tool: Tool, operation: string, args: Resource = {}) =>
      manager.executeTool('candidate', tool, { operation, ...args });
    const resource = async (uri: string) => {
      const [item] = (await manager.readResource('candidate', { uri })).contents;
      assert.ok(item && 'text' in item && typeof item.text === 'string' && item.uri === uri);
      return JSON.parse(item.text).data;
    };

    const { tools } = await manager.listTools('candidate');
    const visible: Tool[] = profile.readOnly ? ['read', 'learn'] : ['read', 'learn', 'write', 'act'];
    assert.deepEqual(tools.map(t => t.name).sort(), visible.sort());
    for (const name of visible) {
      const schema = tools.find(t => t.name === name)?.inputSchema.properties?.operation as { enum?: string[] };
      const operations = Object.keys(expected).filter(op => expected[op] === name);
      assert.deepEqual(schema?.enum?.slice().sort(), [...operations, ...localOperations[name]].sort(), name);
    }
    assert.deepEqual(data(await call('learn', 'catalog'), 'learn catalog'), expected);
    assert.deepEqual(await resource('vapi://catalog'), expected);
    for (const [name, tool] of Object.entries(expected)) {
      const info = await resource('vapi://operations/' + name);
      assert.equal(info.tool, tool, name);
      assert.equal(info.approvalRequired, approval.has(name), name);
      assert.deepEqual(data(await call('learn', 'schema', { params: { operation: name } }), name), info);
    }
    for (const name of denied) {
      const result = await call('learn', 'schema', { params: { operation: name } });
      assert.equal(result.isError, true, name);
      await assert.rejects(resource('vapi://operations/' + name));
    }

    // Check direct calls with arguments even when discovery hides the operation or tool.
    const callBody = {
      assistantId: backend.id, phoneNumberId: 'test-number', number: '+12025550100', callerName: 'Example',
    };
    const params = { id: backend.id };
    const probes: Array<[Tool, string, Resource]> = [
      ['read', 'calls.create', {}],
      ['write', 'campaigns.update', { params, body: { name: 'Synthetic campaign' } }],
    ];
    if (profile.client !== 'standard') {
      probes.push(['read', 'campaigns.list', {}], ['write', 'campaigns.delete', { params }]);
    }
    if (profile.readOnly) {
      probes.push(
        ['write', 'campaigns.delete', { params }],
        ['write', 'assistants.update', { params, body: { firstMessage: 'Synthetic greeting' } }],
        ['act', 'calls.create', { body: callBody }],
      );
    }
    const alphaRead = [...inventory.inclusive.values()].find(op =>
      op.availability === 'alpha' && op.httpMethod === 'GET' && !op.path.includes('{'));
    if (alphaRead) probes.push(['read', alphaRead.operation, {}]);
    for (const [tool, operation, args] of probes) {
      assert.equal((await call(tool, operation, args)).isError, true, tool + ' ' + operation);
    }
    assert.deepEqual(backend.events, []);
    assert.deepEqual(approvals, []);

    if (!profile.client && !profile.readOnly) {
      assert.equal((await call('act', 'calls.create', { body: callBody })).isError, true);
      assert.deepEqual(approvals, ['decline']);
      assertPreparationReads(backend);
    }
    console.log(profile.client ?? 'default', profile.readOnly ? '(read-only)' : '',
      Object.keys(expected).length, 'available,', denied.size, 'denied,', approval.size, 'require approval');
  } finally {
    try {
      await manager.disconnectAllServers();
    } finally {
      await backend.close();
    }
  }
}

function assertPreparationReads(backend: Backend) {
  // Multi-round elicitation can refresh the assistant on continuation.
  assert.ok(backend.events.length > 0);
  for (const event of backend.events) {
    assert.deepEqual(event, { method: 'GET', target: 'seed', status: 200, blocked: false });
  }
}

const [, , binaryPath, manifest] = process.argv;
if (!binaryPath || !manifest) throw new Error('Supply a v3 binary and its operations.tsv');
const binary = resolve(binaryPath);
const inventory = checkCliAvailability();
const policies = new Map<string, string>();
for (const row of (await readFile(manifest, 'utf8')).split(/\r?\n/)) {
  if (!row || row.startsWith('#')) continue;
  const [name, method, path, , policy] = row.split('\t');
  assert.ok(name && ['read', 'write', 'write-approved', 'act', 'blocked'].includes(policy), row);
  assert.ok(!policies.has(name), 'Duplicate manifest operation ' + name);
  const operation = inventory.inclusive.get(name);
  assert.ok(operation, 'Manifest operation absent from CLI inventory: ' + name);
  assert.equal(operation.httpMethod, method, name);
  assert.equal(operation.path, path, name);
  policies.set(name, policy);
}
assert.ok(policies.size, 'Manifest is empty');

for (const profile of [{}, { client: 'anthropic' }, { client: 'standard' }, {
  client: 'standard', readOnly: true,
}] satisfies Profile[]) {
  await verifyDiscovery(binary, policies, inventory, profile);
}
await verifyResponseBudget(binary);
