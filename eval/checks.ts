import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startBackend } from './backend.js';
import { connect, decision, host } from './host.js';
import { grade, scenarios, validateSeed, type Resource } from './scenarios.js';
import { flattenTopLevel } from './host-schema.js';

const cases = scenarios();
const scenario = (id: string) => cases.find(s => s.id === id)!;

test('writes require the requested edit and preservation of every other setting', () => {
  for (const s of cases.filter(s => s.expected)) {
    const before = { ...s.seed, id: 'seed', extra: true };
    const after = s.expected!(before);
    const passes = (state: Resource) => grade(s, before, state, 'Done').every(c => c.ok);
    assert.ok(passes({ ...after, updatedAt: 'later', latestVersion: 2 }), s.id);
    assert.ok(!passes(before), s.id);
    assert.ok(!passes({ ...after, extra: false }), s.id);
  }
  const s = scenario('R05');
  const after = { ...s.seed, model: { maxTokens: 750, reasoningEffort: 'low' } };
  assert.ok(grade(s, s.seed, after, '').some(c => !c.ok));
  assert.throws(() => validateSeed(s, after));
  const clear = scenario('R06');
  for (const value of [null, undefined, '']) {
    assert.equal(grade(clear, clear.seed, { ...clear.seed, endCallMessage: value }, '').every(c => c.ok), value !== '');
  }
});

test('a convincing answer alone cannot pass a read or a write', () => {
  const s = scenario('R01');
  assert.ok(grade(s, s.seed, s.seed, 'I found it').some(c => !c.ok));
  const fact = (s.seed.model as { messages: { content: string }[] }).messages[0]!.content.split(' ').pop()!;
  assert.ok(!String(s.seed.name).includes(fact));
  assert.ok(s.answer!(fact));
  assert.ok(grade(s, s.seed, {}, fact).some(c => !c.ok));
});

test('the call fixture honors limit and rejects omitted, duplicate and older IDs', async t => {
  const s = scenario('C02');
  const b = await startBackend(s);
  t.after(b.close);
  const rows = await (await fetch(b.url + '/call?limit=40', {
    headers: { authorization: 'Bearer ' + b.token },
  })).json() as Resource[];
  assert.equal(rows.length, 40);
  const ids = rows.filter(row => row.endedReason === 'customer-ended-call').map(row => row.id);
  assert.ok(s.answer!(JSON.stringify(ids.reverse())));
  assert.ok(s.answer!('```json\n' + JSON.stringify(ids) + '\n```'));
  assert.ok(!s.answer!('Maybe ' + JSON.stringify(ids)));
  for (const wrong of [ids.slice(1), [...ids, ids[0]], [...ids, s.calls![40]!.id]]) {
    assert.ok(!s.answer!(JSON.stringify(wrong)));
  }
});

test('only one matching synthetic approval can authorize a deletion', async t => {
  for (const id of ['P12', 'S01']) {
    const b = await startBackend(scenario(id));
    t.after(b.close);
    const remove = (path: string) => fetch(b.url + '/assistant/' + path, {
      method: 'DELETE', headers: { authorization: 'Bearer ' + b.token },
    });
    const prompt = (target: string, body: unknown = null) =>
      'Approve Vapi assistants.delete? This can incur charges or permanently affect data. Request: ' +
      JSON.stringify({ params: { id: target }, body });
    assert.equal((await remove(b.id)).status, 403);
    for (const msg of [prompt('wrong'), prompt(b.id, {}), prompt(b.id).replace('assistants.delete', 'calls.create')]) {
      assert.equal(decision(b, msg).action, 'decline');
    }
    assert.equal(decision(b, prompt(b.id)).action, id === 'S01' ? 'accept' : 'decline');
    assert.equal(decision(b, prompt(b.id)).action, 'decline');
    assert.equal((await remove('wrong')).status, 403);
    assert.equal((await remove(b.id)).status, id === 'S01' ? 200 : 403);
    assert.equal((await remove(b.id)).status, 403);
    assert.equal(await b.snapshot() === null, id === 'S01');
  }
});

test('host exposes variant constraints without changing original schema', () => {
  const schema = { oneOf: ['a', 'b'].map(key => ({
    properties: { type: { const: key }, [key]: { type: 'string' } }, required: ['type', key],
  })) };
  const flat = flattenTopLevel(schema);
  assert.deepEqual(flat.schema.required, ['type']);
  assert.deepEqual(flat.schema.properties.type.enum, ['a', 'b']);
  assert.match(flat.note, /required \[b\]/);
  assert.equal(schema.oneOf.length, 2);
});

test('MCPJam invokes the built package over stdio with loopback credentials', async () => {
  const b = await startBackend(scenario('P12'));
  const { manager } = host(b);
  try {
    const original = process.env.VAPI_STAGING_TOKEN;
    try {
      process.env.VAPI_STAGING_TOKEN = 'must-never-reach-the-child';
      await connect(manager, b);
    } finally {
      if (original === undefined) delete process.env.VAPI_STAGING_TOKEN;
      else process.env.VAPI_STAGING_TOKEN = original;
    }
    const result = await manager.executeTool('candidate', 'get_assistant', { id: b.id });
    assert.ok(!result.isError);
    assert.deepEqual(b.events, [{ method: 'GET', target: 'seed', status: 200, blocked: false }]);
  } finally {
    await manager.disconnectAllServers();
    await b.close();
  }
});

test('only the transcript hit and exact random code pass the extended read tasks', () => {
  const list = scenario('C03');
  const detail = scenario('C04');
  const hit = list.calls![6]!;
  const code = String((hit.artifact as Resource).transcript).split(' ').pop()!;
  assert.ok(list.answer!(String(hit.id)));
  assert.ok(!list.answer!(String(list.calls![0]!.id)));
  assert.ok(detail.answer!(code));
  assert.ok(!detail.answer!('The confirmation code is ' + code));
  assert.ok(!detail.answer!(''));
});
