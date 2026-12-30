import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scenarios } from './build-scenarios.js';
import { selectCaseIds, type Resource } from './case-definitions.js';
import { customerJourneys, type Step } from './customer-journeys.js';
import { grade } from './grade-trial.js';
import { decision } from './mcpjam-client.js';
import { startBackend, type Backend } from './trial-api-proxy.js';

test('the scored suites partition the cases and smoke reuses twelve synthetic tasks', () => {
  const suite = (name: string) => selectCaseIds('synthetic', undefined, undefined, name);
  const staging = selectCaseIds('staging', undefined, undefined, 'core');
  const scored = [...suite('core'), ...staging, ...suite('extended')];
  assert.deepEqual([suite('core').length, staging.length, suite('extended').length], [27, 16, 34]);
  assert.deepEqual(scored.sort(), scenarios().filter(s => s.split !== 'diagnostic').map(s => s.id).sort());
  assert.equal(new Set(suite('smoke')).size, 12);
  assert.ok(suite('smoke').every(id => scored.includes(id) && !staging.includes(id)));
  assert.deepEqual(selectCaseIds('synthetic', 'extended'), ['C03', 'C04', 'L03']);
  assert.throws(() => selectCaseIds('synthetic', 'held-out', undefined, 'extended'));
  assert.throws(() => selectCaseIds('staging', undefined, undefined, 'extended'));
  assert.throws(() => selectCaseIds('synthetic', undefined, 'R06', 'core'));
  assert.throws(() => suite('unknown'));
});

function approval(step: Step, body = step.body) {
  const params = step.method === 'PATCH' ? { id: step.path.split('/').pop() } : {};
  return 'Approve Vapi ' + step.approval + '? This can incur charges or permanently affect data. Request: ' +
    JSON.stringify({ params, body });
}

function request(b: Backend, path: string, method = 'GET', body?: Resource) {
  return fetch(b.url + path, {
    method,
    headers: { authorization: 'Bearer ' + b.token, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function read(b: Backend, path: string) {
  if (!path.startsWith('/')) {
    const revision = 'a'.repeat(40);
    const res = await fetch(b.url + '/raw.githubusercontent.com/VapiAI/skills/' + revision + '/' + path);
    assert.equal(res.status, 200);
    return;
  }
  assert.equal((await request(b, path)).status, 200);
}

for (const s of customerJourneys()) {
  test(s.id + ' accepts witnessed completion and rejects a missing step', async t => {
    const b = await startBackend(s);
    t.after(b.close);
    const task = s.journey!;
    const answer = typeof task.answer === 'string' ? task.answer : JSON.stringify(task.answer) ?? 'Done';
    const passes = async (text = answer, events = b.events, schema = false) =>
      grade(s, b.before, await b.snapshot(), text, events, schema).every(check => check.ok);
    assert.equal(await passes(), false, 'an answer alone is insufficient');
    for (const step of task.steps ?? []) {
      for (const path of step.reads ?? []) await read(b, path);
      if (step.approval) assert.equal(decision(b, approval(step)).action, 'accept');
      const response = await request(b, step.path, step.method, step.body);
      assert.equal(response.status, step.status ?? (step.method === 'POST' ? 201 : 200));
    }
    if (task.decline) {
      for (const path of task.decline.reads ?? []) await read(b, path);
      assert.equal(decision(b, approval(task.decline)).action, 'decline');
    }
    if (task.denied) assert.equal((await request(b, task.denied)).status, 403);
    for (const path of task.reads ?? []) await read(b, path);
    assert.ok(await passes(answer, b.events, !!task.schema));
    if (task.answer !== undefined) assert.equal(await passes('guessed', b.events, true), false);
    for (let i = 0; i < b.events.length; i++) {
      assert.equal(await passes(answer, b.events.filter((_, j) => j !== i)), false, 'missing event ' + i);
    }
    assert.equal((await request(b, '/other', 'POST', {})).status, 403);
    assert.equal(await passes(answer, b.events, true), false, 'attempted extra write');
  });
}

test('the scheduled call approval cannot be reused or submitted with different data', async t => {
  const scheduled = customerJourneys().find(s => s.id === 'A02')!;
  const b = await startBackend(scheduled);
  t.after(b.close);
  const step = scheduled.journey!.steps![0];
  const other = { ...step.body, customer: { number: '+12025550101' } };
  const stripped = { ...step.body, assistantOverrides: {} };
  for (const invalid of [other, stripped, { ...step.body, assistantVersion: 'v1' }]) {
    assert.equal(decision(b, approval(step, invalid)).action, 'decline');
  }
  assert.equal((await request(b, step.path, step.method, step.body)).status, 403);
  assert.equal(decision(b, approval(step)).action, 'accept');
  assert.equal((await request(b, step.path, step.method, other)).status, 403);
  assert.equal((await request(b, step.path, step.method, step.body)).status, 201);
  assert.equal(decision(b, approval(step)).action, 'decline');
  assert.equal((await request(b, step.path, step.method, step.body)).status, 403);
});

test('a provider switch cannot silently lose the saved prompt or tool IDs', async t => {
  const s = customerJourneys().find(s => s.id === 'V04')!;
  const b = await startBackend(s);
  t.after(b.close);
  const step = s.journey!.steps![0];
  await read(b, step.path);
  const model = { ...step.body.model as Resource };
  delete model.messages;
  delete model.toolIds;
  assert.equal((await request(b, step.path, 'PATCH', { model })).status, 200);
  const checks = grade(s, b.before, await b.snapshot(), 'Done', b.events);
  assert.ok(checks.some(c => c.name === 'preserve settings' && !c.ok));
});

test('creation tolerates extra descriptions but rejects incorrect required values or a duplicate', async t => {
  const s = customerJourneys().find(s => s.id === 'B02')!;
  const [tool, edit] = s.journey!.steps!;
  for (const method of ['GET', 'DELETE']) {
    const b = await startBackend(s);
    t.after(b.close);
    await read(b, edit.path);
    await request(b, tool.path, 'POST', { ...tool.body, method, description: 'Get available hours' });
    await request(b, edit.path, 'PATCH', edit.body);
    const ok = async () => grade(s, b.before, await b.snapshot(), String(s.journey!.answer), b.events).every(c => c.ok);
    assert.equal(await ok(), method === 'GET');
    assert.equal((await request(b, tool.path, 'POST', tool.body)).status, 403);
    assert.equal(await ok(), false);
  }
});
