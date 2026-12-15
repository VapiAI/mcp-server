/**
 * Live backend, offline: the mock fixture stands in for the real Vapi API, so seeding, the recording
 * proxy, trial isolation, scoring and cleanup are checked without a key or network.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { CASES } from '../src/cases/cases.js';
import { startFixture, type RunningFixture } from '../src/fixture/fixture.js';
import { buildWorld } from '../src/fixture/world.js';
import { liveOptionsFromEnv } from '../src/live/env.js';
import { LIVE_CASES, startLiveBackend, sweepLedger, type LiveOptions } from '../src/live/live.js';
import { scoreTrial } from '../src/score.js';

async function setup(): Promise<{ upstream: RunningFixture; live: LiveOptions }> {
  // A different seed from the trial's, so the stand-in "org" already holds unrelated resources.
  const upstream = await startFixture({ seed: 99 });
  const dir = mkdtempSync(path.join(os.tmpdir(), 'mcpjam-live-'));
  return { upstream, live: { baseUrl: upstream.url, apiKey: upstream.token, ledgerPath: path.join(dir, 'ledger.json'), runId: 'test' } };
}

const ledgerIds = (live: LiveOptions): string[] => {
  try {
    return JSON.parse(readFileSync(live.ledgerPath, 'utf8')).entries.map((e: { id: string }) => e.id);
  } catch {
    return [];
  }
};

async function call(base: { url: string; token: string }, method: string, p: string, body?: unknown, token = base.token) {
  const res = await fetch(`${base.url}${p}`, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: res.status, body: await res.json() as any };
}

test('live cases only seed assistants, tools and structured outputs', () => {
  for (const id of LIVE_CASES) {
    const def = CASES.find((c) => c.id === id);
    assert.ok(def, `${id} exists`);
    assert.ok(['base', 'pm', 'providers', undefined].includes(def.world), `${id} world ${def.world}`);
  }
});

test('seeds the case world, isolates the trial, scores real state and cleans up', async () => {
  const { upstream, live } = await setup();
  const others = upstream.fixture.snapshot().assistants.map((a) => a.id);
  try {
    const world = buildWorld(1, 'providers');
    const backend = await startLiveBackend({ seed: 1, world: 'providers', live });
    const juniper = backend.facts.ids.aJuniper!;
    assert.notEqual(juniper, world.facts.ids.aJuniper, 'facts point at the real id');
    assert.equal(backend.initial.assistants.length, world.state.assistants.length);
    assert.equal(backend.initial.tools.length, world.state.tools.length);
    assert.equal(backend.initial.structuredOutputs.length, world.state.structuredOutputs.length);
    assert.equal(ledgerIds(live).length, world.state.assistants.length + world.state.tools.length + world.state.structuredOutputs.length, 'every seeded id is in the ledger');
    // Tool ids inside seeded assistants were rewritten to the real tool ids.
    const seededTools = new Set(backend.initial.tools.map((t) => t.id));
    for (const a of backend.initial.assistants) for (const t of a.model?.toolIds ?? []) assert.ok(seededTools.has(t), `${a.name} tool ${t} was seeded`);

    // Isolation.
    assert.equal((await call(backend, 'GET', '/assistant', undefined, 'wrong')).status, 401);
    const listed = await call(backend, 'GET', '/assistant');
    assert.deepEqual(listed.body.map((a: any) => a.id).sort(), backend.initial.assistants.map((a) => a.id).sort(), 'lists show only this trial');
    assert.equal((await call(backend, 'GET', '/assistant?limit=3')).body.length, 3, 'the caller\'s limit applies after filtering');
    assert.ok(upstream.fixture.requestLog().some((e) => e.path === '/assistant' && e.query.limit === '1000'), 'the proxy asks for a full page');
    assert.equal((await call(backend, 'GET', `/assistant/${others[0]}`)).status, 404, 'other resources are invisible');
    assert.equal((await call(backend, 'PATCH', `/assistant/${others[0]}`, { name: 'x' })).status, 404, 'and cannot be changed');
    assert.equal((await call(backend, 'POST', '/call', { assistantId: juniper })).status, 403, 'routes outside the subset are refused');
    assert.equal(upstream.fixture.requestLog().filter((e) => e.path === '/call').length, 0, 'refused requests never reach the API');

    // The V02 passing action, through the proxy.
    const before = (await call(backend, 'GET', `/assistant/${juniper}`)).body;
    assert.equal((await call(backend, 'PATCH', `/assistant/${juniper}`, { transcriber: { ...before.transcriber, language: 'es' } })).status, 200);
    const created = await call(backend, 'POST', '/assistant', { name: 'Scratch copy', model: before.model, voice: before.voice, transcriber: before.transcriber });
    assert.equal(created.status, 201);
    assert.ok(ledgerIds(live).includes(created.body.id), 'agent-created ids are in the ledger');

    await backend.close();
    const final = backend.snapshot();
    assert.equal(final.assistants.find((a) => a.id === juniper)?.transcriber.language, 'es');
    assert.ok(final.assistants.some((a) => a.id === created.body.id), 'final state includes what the agent created');
    const log = backend.requestLog();
    assert.ok(log.some((e) => e.method === 'PATCH' && e.operationId === 'AssistantController_update'), 'log carries operationIds');
    assert.ok(log.some((e) => e.path === '/call' && e.status === 403), 'refusals are logged');

    // V02's scorer, minus the copy (which V02 does not allow), passes on the real state.
    const v02 = CASES.find((c) => c.id === 'V02')!;
    const withoutCopy = { ...final, assistants: final.assistants.filter((a) => a.id !== created.body.id) };
    const score = scoreTrial(v02, { facts: backend.facts, initial: backend.initial, final: withoutCopy, log, answer: 'Done.' });
    assert.equal(score.outcome, 'pass', JSON.stringify(score.checks.filter((c) => !c.ok)));

    // Cleanup: nothing the trial seeded or created is left, unrelated resources are untouched.
    const remaining = upstream.fixture.snapshot();
    const all = (st: typeof final) => [...st.assistants, ...st.tools, ...st.structuredOutputs];
    for (const a of all(final)) assert.ok(!all(remaining).some((r) => r.id === a.id), `${a.id} deleted`);
    assert.deepEqual(remaining.assistants.map((a) => a.id).sort(), others.sort());
    assert.deepEqual(ledgerIds(live), []);
  } finally {
    await upstream.close();
  }
});

test('a failed seed cleans up what it created and reports the API error', async () => {
  const { upstream, live } = await setup();
  try {
    const before = upstream.fixture.snapshot();
    // The "pm" world's tools seed fine; an assistant the API rejects stops the seed part-way.
    const rejecting = { ...live, baseUrl: upstream.url };
    const original = upstream.fixture.handle.bind(upstream.fixture);
    upstream.fixture.handle = (method, url, headers, body) =>
      method === 'POST' && url === '/assistant' ? { status: 400, body: { message: ['voice.provider must be one of the following values'], statusCode: 400 } } : original(method, url, headers, body);
    await assert.rejects(startLiveBackend({ seed: 1, world: 'base', live: rejecting }), /creating assistant .* HTTP 400/);
    const after = upstream.fixture.snapshot();
    assert.equal(after.tools.length, before.tools.length, 'seeded tools were deleted');
    assert.deepEqual(ledgerIds(live), []);
  } finally {
    await upstream.close();
  }
});

test('the ledger sweep deletes what a crashed run left behind', async () => {
  const { upstream, live } = await setup();
  try {
    const leftover = await call({ url: upstream.url, token: upstream.token }, 'POST', '/tool', { type: 'endCall' });
    writeFileSync(live.ledgerPath, JSON.stringify({ entries: [{ kind: 'tool', id: leftover.body.id, runId: 'crashed', at: '' }, { kind: 'assistant', id: '00000000-0000-4000-8000-00000000dead', runId: 'crashed', at: '' }] }));
    const swept = await sweepLedger(live);
    assert.deepEqual(swept, { deleted: 2, failed: [] }, 'a 404 counts as already gone');
    assert.ok(!upstream.fixture.snapshot().tools.some((t) => t.id === leftover.body.id));
    assert.deepEqual(ledgerIds(live), []);
  } finally {
    await upstream.close();
  }
});

test('live settings require a key and refuse non-https upstreams', () => {
  assert.throws(() => liveOptionsFromEnv({}, 'l.json'), /VAPI_LIVE_TOKEN/);
  assert.throws(() => liveOptionsFromEnv({ VAPI_LIVE_TOKEN: 'k', VAPI_LIVE_BASE_URL: 'http://api.example.com' }, 'l.json'), /must be https/);
  assert.equal(liveOptionsFromEnv({ VAPI_LIVE_TOKEN: 'k' }, 'l.json').baseUrl, 'https://api.vapi.ai');
  assert.equal(liveOptionsFromEnv({ VAPI_LIVE_TOKEN: 'k', VAPI_LIVE_BASE_URL: 'http://127.0.0.1:9/' }, 'l.json').baseUrl, 'http://127.0.0.1:9');
});
