/** Fixture semantics the cases depend on. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FixtureClient, startFixture, VapiFixture } from '../src/fixture/fixture.js';
import { buildWorld } from '../src/fixture/world.js';

test('world is deterministic per seed and differs across seeds', () => {
  assert.deepEqual(buildWorld(3), buildWorld(3));
  assert.notEqual(buildWorld(3).facts.nonces.harborEscalation, buildWorld(4).facts.nonces.harborEscalation);
});

test('seed is heavy and realistic where the plan says so', () => {
  const { state } = buildWorld(1);
  const prompt = (name: string) => state.assistants.find((a) => a.name === name)!.model.messages[0].content.length;
  assert.ok(prompt('Harbor Dental Receptionist') >= 6000 && prompt('Harbor Dental Receptionist') <= 10_500);
  assert.ok(prompt('Northwind Billing Support') >= 7000);
  assert.equal(state.calls.length, 60);
  assert.ok(state.squads[0]!.members.some((m: any) => m.assistantOverrides?.model));
  assert.ok(state.tools.filter((t) => t.type === 'apiRequest').every((t) => t.name && t.messages?.length));
});

test('PATCH replaces top-level fields wholesale; null deletes', () => {
  const f = new VapiFixture();
  const c = new FixtureClient(f);
  const id = f.facts.ids.aHarbor;
  const r = c.request('PATCH', `/assistant/${id}`, { model: { provider: 'openai', model: 'gpt-4.1', messages: [{ role: 'system', content: 'x' }] }, endCallMessage: null });
  assert.equal(r.status, 200);
  const a = c.get(`/assistant/${id}`);
  assert.equal(a.model.temperature, undefined, 'model.temperature should be dropped');
  assert.equal(a.model.toolIds, undefined);
  assert.equal('endCallMessage' in a, false);
  assert.equal(a.voice.voiceId, 'sarah', 'fields not sent are untouched');
});

test('validation 400s use the real error shape', () => {
  const f = new VapiFixture();
  const c = new FixtureClient(f);
  const r = c.request('PATCH', `/assistant/${f.facts.ids.aCedar}`, { voice: { provider: 'elevenlabs', voiceId: 'paula' } });
  assert.equal(r.status, 400);
  assert.deepEqual(Object.keys(r.body as object).sort(), ['error', 'message', 'statusCode']);
  assert.ok(Array.isArray((r.body as any).message));
  assert.equal(c.request('PATCH', `/assistant/${f.facts.ids.aNorthwind}`, { maxDurationSeconds: 86400 }).status, 400);
  assert.equal(c.request('PATCH', `/assistant/${f.facts.ids.aCedar}`, { model: { provider: 'openai', model: 'gpt-6.1-terra' } }).status, 200, 'unknown model names are accepted');
});

test('unknown routes 404, unimplemented spec routes 501, all logged with operationId', () => {
  const f = new VapiFixture();
  const c = new FixtureClient(f);
  assert.equal(c.request('GET', '/not-a-route').status, 404);
  assert.equal(c.request('GET', `/call/${f.facts.ids.callC03}/pcap`).status, 501);
  assert.equal(c.request('GET', '/assistant?limit=2').status, 200);
  const log = f.requestLog();
  assert.deepEqual(log.map((e) => [e.method, e.path, e.status, e.operationId]), [
    ['GET', '/not-a-route', 404, null],
    ['GET', `/call/${f.facts.ids.callC03}/pcap`, 501, 'CallArtifactController_pcapDownload'],
    ['GET', '/assistant', 200, 'AssistantController_findAll'],
  ]);
  assert.deepEqual(log[2]!.query, { limit: '2' });
});

test('HTTP server: bearer token required, control endpoints hidden without the control header', async () => {
  const f = await startFixture();
  try {
    assert.equal((await fetch(`${f.url}/assistant`)).status, 401);
    assert.equal((await fetch(`${f.url}/assistant`, { headers: { authorization: `Bearer ${f.token}` } })).status, 200);
    assert.equal((await fetch(`${f.url}/__fixture/log`)).status, 404);
    const log = await (await fetch(`${f.url}/__fixture/log`, { headers: { 'x-fixture-control': f.controlToken } })).json();
    assert.equal(log.length, 2, 'control requests are not logged');
  } finally {
    await f.close();
  }
});

test('created calls: scheduled stay scheduled; immediate calls end on first read with a transcript', () => {
  const f = new VapiFixture();
  const c = new FixtureClient(f);
  const ids = f.facts.ids;
  const s = c.post('/call', { assistantId: ids.aOutbound, phoneNumberId: ids.pnOutbound, customer: { number: '+14155550177' }, schedulePlan: { earliestAt: '2026-11-19T15:00:00Z' } });
  const n = c.post('/call', { assistantId: ids.aOutbound, phoneNumberId: ids.pnOutbound, customer: { number: '+14155550188' } });
  assert.equal(s.status, 'scheduled');
  assert.equal(n.status, 'queued');
  assert.equal(c.get(`/call/${s.id}`).status, 'scheduled');
  const done = c.get(`/call/${n.id}`);
  assert.equal(done.status, 'ended');
  assert.match(done.artifact.transcript, /Biscuit/);
  assert.equal(c.request('POST', '/call', { assistantId: ids.aOutbound, phoneNumberId: ids.pnOutbound }).status, 400);
});

test('pm world = base world plus the PM account; base facts and rows unchanged', () => {
  for (const seed of [1, 7]) {
    const base = buildWorld(seed);
    const pm = buildWorld(seed, 'pm');
    assert.deepEqual(buildWorld(seed, 'pm'), pm, 'pm world deterministic');
    const { pm: extra, ...rest } = pm.facts.expect;
    assert.deepEqual(rest, base.facts.expect);
    for (const k of ['assistants', 'tools', 'phoneNumbers'] as const) assert.deepEqual(pm.state[k].slice(0, base.state[k].length), base.state[k]);
    assert.deepEqual(pm.state.calls.filter((c) => c.assistantId !== pm.facts.ids.aGroom), base.state.calls);
    assert.deepEqual(extra.counts, { assistants: 14, phoneNumbers: 5, tools: 8 }, 'more than 10 assistants, so a 10-item page is incomplete');
  }
});

test('pm world supports the scorecard cases', () => {
  for (const seed of [1, 7]) {
    const { state, facts } = buildWorld(seed, 'pm');
    const groom = state.assistants.find((a) => a.id === facts.ids.aGroom)!;
    const prompt = groom.model.messages[0].content as string;
    assert.ok(prompt.length >= 5000 && !/rabies|vaccin/i.test(prompt), 'multi-KB prompt with no rabies line yet');
    assert.ok(!groom.model.toolIds.some((id: string) => state.tools.find((t) => t.id === id)?.type === 'endCall'), 'no endCall attached');
    assert.equal(state.phoneNumbers.find((p) => p.id === facts.ids.pnGroom)!.assistantId, undefined, 'number not routed yet');
    const newest = state.calls[0]!;
    assert.equal(newest.id, facts.ids.callGroomEarly, 'the early-ended grooming call is the newest call in the org');
    assert.equal(newest.endedReason, 'exceeded-max-duration');
    assert.equal((Date.parse(newest.endedAt) - Date.parse(newest.startedAt)) / 1000, groom.maxDurationSeconds);
    assert.ok(newest.artifact.messages.at(-1).secondsFromStart < groom.maxDurationSeconds);
    assert.ok(state.calls.filter((c) => c.assistantId === facts.ids.aGroom && c.id !== newest.id).every((c) => Date.parse(c.endedAt) - Date.parse(c.startedAt) < 120_000));
    const groomCalls = state.calls.filter((c) => c.assistantId === facts.ids.aGroom).map((c) => Date.parse(c.createdAt));
    assert.equal(groomCalls.filter((t) => t >= Date.parse('2026-11-16T00:00:00Z')).length, 6, 'Monday-to-now count');
    assert.equal(groomCalls.filter((t) => t >= Date.parse(facts.now) - 7 * 86400_000).length, 6, 'last-7-days count is the same');
    assert.notEqual(facts.expect.pm.allCallsThisWeek, 6, 'other assistants took calls this week');
  }
});

test('assistant PATCH shallow-merges server settings while replacing the model', () => {
  const f = new VapiFixture();
  const c = new FixtureClient(f);
  const path = `/assistant/${f.facts.ids.aHarbor}`;
  const url = 'https://example.org/hook';
  c.patch(path, {server: {url, timeoutSeconds: 10, headers: {old: '1'}}});
  c.patch(path, {server: {timeoutSeconds: 15, headers: {new: '2'}}});
  assert.deepEqual(c.get(path).server, {url, timeoutSeconds: 15, headers: {new: '2'}});
});
