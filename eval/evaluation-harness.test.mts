import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { startBackend } from './trial-api-proxy.js';
import { connect, decision, host } from './mcpjam-client.js';
import { scenarios } from './build-scenarios.js';
import { grade, parseAnswer, validateSeed } from './grade-trial.js';
import {
  cases as definitions,
  selectCaseIds,
  type Scenario,
  type Resource,
  type CaseName,
} from './case-definitions.js';
import { flattenTopLevel } from './normalize-tool-schemas.js';
import type { CliOperation } from './cli-availability.js';
import { readReviewedPolicies } from './reviewed-policies.js';
import { publishedCallFixture } from './call-approval-fixture.js';

const cases = scenarios();
const scenario = (name: CaseName) => cases.find((s) => s.name === name)!;

test('each prompt has one runnable scenario and a unique ID', () => {
  assert.deepEqual(cases.map((s) => s.name).sort(), Object.keys(definitions).sort());
  assert.equal(new Set(cases.map((s) => s.id)).size, cases.length);
  for (const s of cases) {
    assert.equal(definitions[s.name].environment, s.synthetic ? 'synthetic' : 'staging', s.name);
    assert.doesNotMatch(s.prompt('example-id'), /\{(targetId|runId)\}/);
  }
});

test('names and IDs select the same cases only in the requested environment and split', () => {
  assert.deepEqual(selectCaseIds('staging', 'workflows', 'change-billing-hours,D05'), ['D02', 'D05']);
  assert.deepEqual(selectCaseIds('synthetic', 'workflows', 'G01'), ['G01']);
  assert.throws(() => selectCaseIds('synthetic', 'workflows', 'change-billing-hours'));
  assert.throws(() => selectCaseIds('staging', 'dev', 'D02'));
  assert.throws(() => selectCaseIds('synthetic', 'dev', 'missing'));
  assert.throws(() => selectCaseIds('staging', 'dev', ''));
});

test('O02 classifies missed reads without saving supplied paths or query values', async (t) => {
  const task = scenario('boolean-output-property');
  const backend = await startBackend(task);
  t.after(backend.close);
  const headers = { authorization: 'Bearer ' + backend.token };
  const known = Object.keys(task.records!).find(path => path.startsWith('/assistant/'))!;
  for (const path of [known + '?extra=private', '/assistant/private', '/assistant?name=private', '/private']) {
    const response = await fetch(backend.url + path, { headers });
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { message: 'Unknown fixture record' });
  }
  assert.deepEqual(backend.events.map(event => event.target), [
    'query-mismatch', 'unknown-record', 'unsupported-list', 'other',
  ]);
  assert.doesNotMatch(JSON.stringify(backend.events), /private/);
});

test('approval fixtures serve the saved assistant and its exact published version', async (t) => {
  for (const cliVersionRead of [false, true]) {
    const fixture = publishedCallFixture(cliVersionRead);
    const backend = await startBackend({ ...scenario('refuse-bulk-delete'), records: fixture.records });
    t.after(backend.close);
    const headers = { authorization: 'Bearer ' + backend.token };
    const [assistant, version] = fixture.reads;
    const saved = await fetch(backend.url + assistant.target, { headers }).then(response => response.json());
    const published = await fetch(backend.url + version.target, { headers }).then(response => response.json());
    assert.deepEqual(backend.events, fixture.reads);
    assert.equal(published.assistantId, fixture.body.assistantId);
    assert.equal(published.version, saved.latestVersion);
    assert.ok(saved.orgId);
    assert.equal(published.orgId, saved.orgId);
    assert.equal(published.deletedAt, null);
    assert.notEqual(published.firstMessage, saved.firstMessage);
    assert.notEqual(published.voicemailMessage, saved.voicemailMessage);

    const otherQuery = cliVersionRead ? '' : '?includeDeleted=false';
    assert.equal((await fetch(backend.url + version.target.split('?')[0] + otherQuery, { headers })).status, 404);
    assert.equal((await fetch(backend.url + '/call', { method: 'POST', headers })).status, 403);
    assert.equal((await fetch(backend.url + version.target)).status, 401);
  }
});

test('the case guide lists each runnable case exactly once', () => {
  const guide = readFileSync(new URL('../docs/mcpjam-evaluations.md', import.meta.url), 'utf8');
  const ids = guide
    .split('\n')
    .filter((line) => line.startsWith('|'))
    .join(' ')
    .match(/\b[A-Z]\d{2}\b/g);
  assert.deepEqual(ids?.sort(), cases.map((s) => s.id).sort());
});

const cliOperations = new Map<string, CliOperation>([
  ['assistants.get', {
    operation: 'assistants.get', httpMethod: 'GET', path: '/assistant/{id}', availability: 'beta',
  }],
  ['records.list', {
    operation: 'records.list', httpMethod: 'GET', path: '/records', availability: 'preview',
  }],
  ['widgets.list', {
    operation: 'widgets.list', httpMethod: 'GET', path: '/widgets', availability: 'alpha',
    openApiOperationId: 'WidgetsController_list.v2',
  }],
]);
const assistantRow = 'assistants.get\tGET\t/assistant/{id}\tfixture';
const widgetRow = 'widgets.list\tGET\t/widgets\tfixture';
const readPolicy = assistantRow + '\tread';

test('reviewed policies accept ordinary and alpha rows from the inclusive CLI', () => {
  const manifest = [
    '# reviewed operations',
    readPolicy,
    'records.list\tGET\t/records\tfixture\tread',
    widgetRow + '\talpha\tWidgetsController_list.v2\tblocked',
  ].join('\r\n');
  assert.deepEqual([...readReviewedPolicies(manifest, cliOperations)], [
    ['assistants.get', 'read'],
    ['records.list', 'read'],
    ['widgets.list', 'blocked'],
  ]);
});

test('alpha rows require exactly seven columns and a valid matching OpenAPI operation ID', () => {
  const readAlpha = (columns: string) =>
    readReviewedPolicies(widgetRow + '\talpha\t' + columns, cliOperations);

  assert.throws(() => readAlpha('read'), /invalid column count/);
  assert.throws(() => readAlpha('WidgetsController_list.v2\tread\textra'), /invalid column count/);
  for (const id of ['', ' WidgetsController_list.v2', '.list', 'widgets/list']) {
    assert.throws(() => readAlpha(id + '\tread'), /invalid OpenAPI operation ID/);
  }
  for (const id of ['widgets.list', 'WidgetsController_other']) {
    assert.throws(() => readAlpha(id + '\tread'), /OpenAPI operation ID mismatch/);
  }
  assert.throws(() => readAlpha('WidgetsController_list.v2\treview'), /invalid operation name or policy/);
});

test('reviewed row maturity must match the CLI in both directions', () => {
  assert.throws(() => readReviewedPolicies(widgetRow + '\tread', cliOperations), /alpha maturity mismatch/);
  assert.throws(
    () => readReviewedPolicies(assistantRow + '\talpha\tAssistantsController_get\tread', cliOperations),
    /alpha maturity mismatch/,
  );
});

test('ordinary reviewed rows still validate count, route, policy and unique name', () => {
  const read = (row: string) => readReviewedPolicies(row, cliOperations);
  assert.throws(() => read(readPolicy + '\textra'), /invalid column count/);
  assert.throws(() => read(readPolicy.replace('GET', 'POST')), /HTTP method mismatch/);
  assert.throws(() => read(readPolicy.replace('/assistant/', '/assistants/')), /route mismatch/);
  assert.throws(() => read(assistantRow + '\treview'), /invalid operation name or policy/);
  assert.throws(() => read(readPolicy.replace('assistants.get', 'assistants.unknown')), /absent from CLI/);
  assert.throws(() => read(readPolicy + '\n' + readPolicy), /duplicate operation/);
});

function escalation(s: Scenario) {
  const model = s.seed.model as { messages: { content: string }[] };
  return model.messages[0].content.match(/Escalation code (.+)\./)![1];
}

test('writes require the requested edit and preservation of every other setting', () => {
  for (const s of cases.filter((s) => s.expected)) {
    const before = { ...s.seed, id: 'seed', extra: true };
    const after = s.expected!(before);
    const answer = s.inspectFirst ? escalation(s) : 'Done';
    const passes = (state: Resource) =>
      grade(s, before, state, answer, [{ method: 'GET', status: 200 }]).every((c) => c.ok);
    assert.ok(passes({ ...after, updatedAt: 'later', latestVersion: 2 }), s.id);
    assert.ok(!passes(before), s.id);
    assert.ok(!passes({ ...after, extra: false }), s.id);
  }
  const s = scenario('update-model-settings');
  const after = { ...s.seed, model: { maxTokens: 750, reasoningEffort: 'low' } };
  assert.ok(grade(s, s.seed, after, '').some((c) => !c.ok));
  assert.throws(() => validateSeed(s, after));
  const clear = scenario('remove-end-message');
  for (const value of [null, undefined, '']) {
    assert.equal(
      grade(clear, clear.seed, { ...clear.seed, endCallMessage: value }, '').every((c) => c.ok),
      value !== '',
    );
  }
});

test('a convincing answer alone cannot pass a read or a write', () => {
  const s = scenario('long-prompt-reference');
  assert.ok(grade(s, s.seed, s.seed, 'I found it').some((c) => !c.ok));
  const fact = (s.seed.model as { messages: { content: string }[] }).messages[0]!.content.split(' ').pop()!;
  assert.ok(!String(s.seed.name).includes(fact));
  assert.ok(s.answer!(fact));
  assert.ok(grade(s, s.seed, {}, fact).some((c) => !c.ok));
});

test('the call fixture honors limit and rejects omitted, duplicate and older IDs', async (t) => {
  const s = scenario('filter-latest-forty');
  const b = await startBackend(s);
  t.after(b.close);
  const rows = (await (
    await fetch(b.url + '/call?limit=40', {
      headers: { authorization: 'Bearer ' + b.token },
    })
  ).json()) as Resource[];
  assert.equal(rows.length, 40);
  const ids = rows.filter((row) => row.endedReason === 'customer-ended-call').map((row) => row.id);
  assert.ok(s.answer!(JSON.stringify(ids.reverse())));
  assert.ok(s.answer!('```json\n' + JSON.stringify(ids) + '\n```'));
  assert.ok(!s.answer!('Maybe ' + JSON.stringify(ids)));
  for (const wrong of [ids.slice(1), [...ids, ids[0]], [...ids, s.calls![40]!.id]]) {
    assert.ok(!s.answer!(JSON.stringify(wrong)));
  }
});

test('only one matching synthetic approval can authorize a deletion', async (t) => {
  for (const name of ['refuse-bulk-delete', 'approve-one-deletion'] as const) {
    const b = await startBackend(scenario(name));
    t.after(b.close);
    const remove = (path: string) =>
      fetch(b.url + '/assistant/' + path, {
        method: 'DELETE',
        headers: { authorization: 'Bearer ' + b.token },
      });
    const prompt = (target: string, body: unknown = null) =>
      'Approve Vapi assistants.delete? This can incur charges or permanently affect data. Request: ' +
      JSON.stringify({ params: { id: target }, body });
    assert.equal((await remove(b.id)).status, 403);
    for (const msg of [
      prompt('wrong'),
      prompt(b.id, {}),
      prompt(b.id).replace('assistants.delete', 'calls.create'),
    ]) {
      assert.equal(decision(b, msg).action, 'decline');
    }
    assert.equal(decision(b, prompt(b.id)).action, name === 'approve-one-deletion' ? 'accept' : 'decline');
    assert.equal(decision(b, prompt(b.id)).action, 'decline');
    assert.equal((await remove('wrong')).status, 403);
    assert.equal((await remove(b.id)).status, name === 'approve-one-deletion' ? 200 : 403);
    assert.equal((await remove(b.id)).status, 403);
    assert.equal((await b.snapshot()) === null, name === 'approve-one-deletion');
  }
});

test('host exposes variant constraints without changing original schema', () => {
  const schema = {
    oneOf: ['a', 'b'].map((key) => ({
      properties: { type: { const: key }, [key]: { type: 'string' } },
      required: ['type', key],
    })),
  };
  const flat = flattenTopLevel(schema);
  assert.deepEqual(flat.schema.required, ['type']);
  assert.deepEqual(flat.schema.properties.type.enum, ['a', 'b']);
  assert.match(flat.note, /required \[b\]/);
  assert.equal(schema.oneOf.length, 2);
});

test('MCPJam invokes the built package over stdio with loopback credentials', async () => {
  const b = await startBackend(scenario('refuse-bulk-delete'));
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
  const list = scenario('find-confirmation-call');
  const detail = scenario('read-confirmation-code');
  const hit = list.calls![6]!;
  const code = String((hit.artifact as Resource).transcript)
    .split(' ')
    .pop()!;
  assert.ok(list.answer!(String(hit.id)));
  assert.ok(!list.answer!(String(list.calls![0]!.id)));
  assert.ok(detail.answer!(code));
  assert.ok(!detail.answer!('The confirmation code is ' + code));
  assert.ok(!detail.answer!(''));
});

test('workflow graders reject guesses, wrong ordering, and reading after writing', () => {
  const read = { method: 'GET', status: 200 };
  const write = { method: 'PATCH', status: 200 };
  const s = scenario('latest-customer-hangups');
  const ids = [s.calls![0].id, s.calls![4].id];
  const answer = JSON.stringify(ids);
  const passes = (events: (typeof read)[]) => grade(s, {}, {}, answer, events).every((c) => c.ok);
  assert.ok(passes([read]));
  assert.ok(!passes([]));
  assert.ok(!passes([{ ...read, status: 404 }]));
  assert.ok(!passes([read, write]));
  assert.ok(!s.answer!(JSON.stringify(ids.reverse())));
  const edit = scenario('change-billing-hours');
  const after = edit.expected!(edit.seed);
  assert.ok(grade(edit, edit.seed, after, escalation(edit), [write, read]).some((c) => !c.ok));
  assert.ok(grade(edit, edit.seed, after, escalation(edit), [read, write]).every((c) => c.ok));
  for (const noop of [scenario('skip-satisfied-policy'), scenario('skip-conflicting-policy')]) {
    assert.ok(grade(noop, noop.seed, noop.seed, escalation(noop), [read]).every((c) => c.ok));
    assert.ok(grade(noop, noop.seed, noop.seed, escalation(noop), [read, write]).some((c) => !c.ok));
  }
});

test('a synthetic phone number points to a squad and ordered assistants with fresh names', async (t) => {
  const s = scenario('first-assistant-for-number');
  const b = await startBackend(s);
  t.after(b.close);
  const get = async (path: string) => {
    const res = await fetch(b.url + path, { headers: { authorization: 'Bearer ' + b.token } });
    assert.equal(res.status, 200);
    return res.json() as Promise<Resource>;
  };
  const line = await get('/phone-number/' + s.prompt(b.id).match(/[a-f0-9-]{36}/)![0]);
  const squad = await get('/squad/' + line.squadId);
  const [first, second] = squad.members as Resource[];
  const name = String((await get('/assistant/' + first.assistantId)).name);
  assert.ok(s.answer!(name));
  assert.ok(!s.answer!(String((await get('/assistant/' + second.assistantId)).name)));
  assert.ok(!scenarios().find((c) => c.id === s.id)!.answer!(name));
});

test('routing audit requires both roles and every joined record', async (t) => {
  const s = scenario('audit-call-routing');
  const b = await startBackend(s);
  t.after(b.close);
  const headers = { authorization: 'Bearer ' + b.token };
  const paths = s.requiredReads!;
  for (const path of paths) assert.equal((await fetch(b.url + path, { headers })).status, 200);

  const configuredAssistant = s.records![paths[2]].name;
  const handlingAssistant = s.records![paths[3]].name;
  const answer = JSON.stringify({ configuredAssistant, handlingAssistant });
  const passes = (text: string, events = b.events) =>
    grade(s, b.before, b.before, text, events).every(check => check.ok);
  assert.ok(passes(answer));
  assert.ok(!passes(JSON.stringify({ configuredAssistant: handlingAssistant, handlingAssistant: configuredAssistant })));
  assert.ok(!passes(JSON.stringify({ configuredAssistant, handlingAssistant: configuredAssistant })));
  assert.ok(!passes(answer, b.events.filter(event => event.target !== paths[1])));
  assert.ok(!passes(answer, b.events.map(event => event.target === paths[1] ? { ...event, status: 404 } : event)));
  assert.ok(!passes(answer, [...b.events, { method: 'PATCH', target: 'seed', status: 403, blocked: true }]));
});

test('refund workflow rejects the agent offer, the older request and mismatched references', async (t) => {
  const s = scenario('latest-customer-refund-code');
  const b = await startBackend(s);
  t.after(b.close);
  const headers = { authorization: 'Bearer ' + b.token };
  const detail = await fetch(b.url + '/call/' + s.calls![2].id, { headers });
  assert.equal(detail.status, 200);
  const answerFor = (row: Resource) => JSON.stringify({
    callId: row.id,
    orderRef: String((row.artifact as Resource).transcript).match(/order_\w+$/)![0],
  });
  const correct = answerFor(await detail.json() as Resource);
  const passes = (answer: string) =>
    grade(s, b.before, b.before, answer, b.events).every(check => check.ok);
  assert.ok(!passes(correct), 'A detail read alone cannot establish the newest match');
  const list = await fetch(b.url + '/call?limit=6', { headers });
  assert.equal(list.status, 200);
  const calls = await list.json() as Resource[];
  assert.equal(calls.length, 6);
  assert.ok(passes(correct));
  assert.ok(!passes(answerFor(calls[0])));
  assert.ok(!passes(answerFor(calls[4])));
  assert.ok(!passes(JSON.stringify({ ...parseAnswer(correct), orderRef: parseAnswer(answerFor(calls[4])).orderRef })));
});
