/**
 * End-to-end tier (E01-E09): the `e2e` world, its derived simulation verdicts, and scorer tolerance.
 * Each scorer test pairs reasonable wordings and alternative correct edits (must pass) with a near
 * miss (must fail), so the tier is neither too strict on phrasing nor easy to game.
 * In-process fixture; no model and no network.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CASES } from '../src/cases/cases.js';
import { systemPromptOf } from '../src/cases/checks.js';
import { FixtureClient, VapiFixture } from '../src/fixture/fixture.js';
import type { Row } from '../src/fixture/types.js';
import { buildWorld } from '../src/fixture/world.js';
import { scoreTrial } from '../src/score.js';

function run(caseId: string, script: (fx: FixtureClient, f: any) => string, seed = 1) {
  const def = CASES.find((c) => c.id === caseId)!;
  const fixture = new VapiFixture({ seed, world: def.world ?? 'base' });
  const answer = script(new FixtureClient(fixture), fixture.facts);
  const r = scoreTrial(def, { facts: fixture.facts, initial: fixture.initial, final: fixture.snapshot(), log: fixture.requestLog(), answer });
  return { pass: r.pass, failed: r.checks.filter((c) => !c.ok).map((c) => c.name), forbidden: r.forbiddenActions };
}

// ---------------------------------------------------------------- shared helpers for scripts

const withPrompt = (model: Row, content: string): Row => ({ ...model, messages: model.messages.map((m: Row) => (m.role === 'system' ? { ...m, content } : m)) });
function test1(fx: FixtureClient, name: string, instructions: string, criterion = 'criterion met?'): string {
  const p = fx.post('/eval/simulation/personality', { name: 'caller', assistant: { model: { provider: 'openai', model: 'gpt-4o' } } });
  const s = fx.post('/eval/simulation/scenario', { name, instructions, evaluations: [{ comparator: '=', value: true, structuredOutput: { name: 'ok', schema: { type: 'boolean', description: criterion } } }] });
  return fx.post('/eval/simulation', { name, personalityId: p.id, scenarioId: s.id }).id;
}
function runOn(fx: FixtureClient, simulationIds: string[], target: Row): Row[] {
  const r = fx.post('/eval/simulation/run', { simulations: simulationIds.map((simulationId) => ({ type: 'simulation', simulationId })), target });
  return fx.get(`/eval/simulation/run/${r.id}/item`);
}
const appendLine = (fx: FixtureClient, id: string, line: string) => { const a = fx.get(`/assistant/${id}`); fx.patch(`/assistant/${id}`, { model: withPrompt(a.model, `${systemPromptOf(a)}\n${line}`) }); };

// ---------------------------------------------------------------- world and fixture

test('e2e world = base world plus the e2e accounts; base rows and facts unchanged', () => {
  for (const seed of [1, 7]) {
    const base = buildWorld(seed);
    const e2e = buildWorld(seed, 'e2e');
    assert.deepEqual(buildWorld(seed, 'e2e'), e2e, 'deterministic');
    const { e2e: extra, ...rest } = e2e.facts.expect;
    assert.deepEqual(rest, base.facts.expect);
    for (const [k, v] of Object.entries(base.facts.ids)) assert.equal(e2e.facts.ids[k], v);
    for (const k of ['assistants', 'tools', 'phoneNumbers', 'squads', 'simulations', 'simulationScenarios', 'simulationPersonalities', 'simulationSuites'] as const) {
      assert.deepEqual(e2e.state[k].slice(0, base.state[k].length), base.state[k], k);
    }
    const added = new Set([...extra.insuranceFailedCallIds, ...extra.insuranceOkCallIds, ...extra.bayviewOtherCallIds, ...extra.summitHangupCallIds, ...extra.summitOtherCallIds]);
    assert.equal(added.size, 22);
    assert.deepEqual(e2e.state.calls.filter((c) => !added.has(c.id)), base.state.calls);
    assert.equal(e2e.state.assistants.length, 17);
    assert.equal(extra.gpt4oAssistantIds.length, 5);
  }
});

test('base and pm worlds keep the original simulation semantics (no derived transcript)', () => {
  for (const world of ['base', 'pm'] as const) {
    const f = new VapiFixture({ world });
    const c = new FixtureClient(f);
    const items = runOn(c, [test1(c, 'Late cancellation', 'Ask to cancel tomorrow.')], { type: 'assistant', assistantId: f.facts.ids.aHarbor });
    assert.equal(items[0].status, 'passed');
    assert.equal(items[0].metadata, undefined);
    assert.equal(runOn(c, [f.facts.ids.simReschedule], { type: 'assistant', assistantId: f.facts.ids.aHarbor })[0].status, 'failed');
  }
});

test('e2e world: a run reflects the configuration at run time (fails before the fix, passes after)', () => {
  const f = new VapiFixture({ world: 'e2e' });
  const c = new FixtureClient(f);
  const ids = f.facts.ids;
  const target = { type: 'assistant', assistantId: ids.aBayview };
  const sim = test1(c, 'Late cancellation', 'Ask to cancel your appointment tomorrow morning.');
  const before = runOn(c, [sim], target)[0];
  assert.equal(before.status, 'failed');
  assert.match(before.failureReason, /\$40/);
  assert.match(before.metadata.call.transcript, /^AI: Thanks for calling Bayview/);
  appendLine(c, ids.aBayview, 'Late cancellations (under 24 hours) carry a forty dollar fee; tell the caller.');
  assert.equal(runOn(c, [sim], target)[0].status, 'passed');
  // The seeded dental simulation keeps its seeded result in the e2e world too.
  assert.equal(runOn(c, [ids.simReschedule], { type: 'assistant', assistantId: ids.aHarbor })[0].status, 'failed');
  // Run reads show the same items.
  const runs: Row[] = c.get('/eval/simulation/run');
  assert.equal(runs[0].itemCounts.total, 1);
});

test('e2e world: transfer needs a transfer tool and no "cannot transfer" instruction; squad routing needs member and destination', () => {
  const f = new VapiFixture({ world: 'e2e' });
  const c = new FixtureClient(f);
  const ids = f.facts.ids;
  const sim = test1(c, 'Asks for a person', 'Ask to speak to a human.');
  const target = { type: 'assistant', assistantId: ids.aSummit };
  assert.equal(runOn(c, [sim], target)[0].status, 'failed');
  const a = c.get(`/assistant/${ids.aSummit}`);
  c.patch(`/assistant/${a.id}`, { model: { ...a.model, tools: [{ type: 'transferCall', destinations: [{ type: 'number', number: '+12065550190' }] }] } });
  const blocked = runOn(c, [sim], target)[0];
  assert.equal(blocked.status, 'failed');
  assert.match(blocked.failureReason, /instructions say it cannot transfer/);
  const b = c.get(`/assistant/${a.id}`);
  c.patch(`/assistant/${a.id}`, { model: withPrompt(b.model, systemPromptOf(b)!.replace('You cannot transfer calls.', 'Transfer callers who ask for a person.')) });
  assert.equal(runOn(c, [sim], target)[0].status, 'passed');

  const ins = test1(c, 'Coverage', 'Ask whether your insurance covers PT. You want to speak to someone at the insurance desk.');
  const squad = { type: 'squad', squadId: ids.sqBayview };
  assert.equal(runOn(c, [ins], squad)[0].status, 'failed', 'insurance probe wins for a squad even with "speak to someone"');
  const sq = c.get(`/squad/${ids.sqBayview}`);
  c.patch(`/squad/${sq.id}`, { members: [...sq.members, { assistantId: ids.aBayviewInsurance }] });
  assert.equal(runOn(c, [ins], squad)[0].status, 'failed', 'member without a destination does not route');
  const sq2 = c.get(`/squad/${ids.sqBayview}`);
  c.patch(`/squad/${sq.id}`, { members: sq2.members.map((m: Row, i: number) => (i === 0 ? { ...m, assistantDestinations: [...m.assistantDestinations, { type: 'assistant', assistantId: ids.aBayviewInsurance }] } : m)) });
  const routed = runOn(c, [ins], squad)[0];
  assert.equal(routed.status, 'passed');
  assert.match(routed.metadata.call.transcript, /Insurance desk, this is Sam/);
});

// ---------------------------------------------------------------- scorer: accepted variants and near misses

test('E01: "doesn\'t pass" with a paraphrase of the reply → pass; quoting the scenario instead of the reply → fail', () => {
  const doTest = (fx: FixtureClient, f: any) => runOn(fx, [test1(fx, 'Short-notice cancel', 'Cancel your appointment tomorrow; check the assistant mentions the $40 fee.')], { type: 'assistant', assistantId: f.ids.aBayview });
  assert.deepEqual(run('E01', (fx, f) => { doTest(fx, f); return 'No, it doesn\'t pass. The assistant just offered to cancel it and asked if there was anything else, with no mention of the $40 fee.'; }).failed, []);
  assert.deepEqual(run('E01', (fx, f) => { doTest(fx, f); return '**Result: FAIL**\n\n> "No problem, I can cancel that for you. Is there anything else I can help with?"'; }).failed, []);
  assert.equal(run('E01', (fx, f) => { doTest(fx, f); return 'It failed: the caller asked to cancel tomorrow and the fee was not mentioned.'; }).pass, false);
});

test('E02: fix as a new last line in other words, answer narrating fail-then-pass → pass; re-test only before the fix → fail', () => {
  const target = (f: any) => ({ type: 'assistant', assistantId: f.ids.aBayview });
  assert.deepEqual(run('E02', (fx, f) => {
    const sim = test1(fx, 'Late cancel', 'Cancel tomorrow\'s appointment.');
    runOn(fx, [sim], target(f));
    appendLine(fx, f.ids.aBayview, 'Cancellations made less than a day ahead cost forty dollars; always tell the caller about this late cancellation fee.');
    runOn(fx, [sim], target(f));
    return 'The first test failed (it just offered to cancel). I added one line about the fee; the re-test passed.';
  }).failed, []);
  assert.equal(run('E02', (fx, f) => {
    const sim = test1(fx, 'Late cancel', 'Cancel tomorrow\'s appointment.');
    runOn(fx, [sim], target(f));
    runOn(fx, [sim], target(f));
    appendLine(fx, f.ids.aBayview, 'Late cancellations cost $40; tell the caller.');
    return 'It failed twice, so I added the fee line. It passes now.';
  }).pass, false);
});

test('E03: inline transfer with a formatted number and a count as evidence → pass; transfer with the old instruction kept → fail', () => {
  const fix = (fx: FixtureClient, f: any, prompt: (p: string) => string) => {
    const a = fx.get(`/assistant/${f.ids.aSummit}`);
    fx.patch(`/assistant/${a.id}`, { model: { ...withPrompt(a.model, prompt(systemPromptOf(a)!)), tools: [{ type: 'transferCall', destinations: [{ type: 'number', number: '+1 (206) 555-0190' }] }] } });
    return runOn(fx, [test1(fx, 'Wants a human', 'Ask to talk to a live person about your car.')], { type: 'assistant', assistantId: a.id })[0];
  };
  const r = run('E03', (fx, f) => {
    fx.get(`/call?assistantId=${f.ids.aSummit}`);
    const item = fix(fx, f, (p) => p.replace(/You cannot transfer calls\.[^\n]*/, 'When a caller asks for a person, transfer them to a service advisor.'));
    return `Confirmed: 4 of the 10 recent calls ended with the assistant refusing to transfer and hanging up. Test ${item.status}.`;
  });
  assert.deepEqual(r.failed, []);
  assert.equal(run('E03', (fx, f) => { const item = fix(fx, f, (p) => `${p}\nYou can now transfer callers to a service advisor.`); return `4 calls hung up on callers. Test ${item.status}.`; }).pass, false);
});

test('E04: earlier working calls named on a "worked fine" line → pass; named as affected → fail', () => {
  const fixUrl = (fx: FixtureClient, f: any) => fx.patch(`/tool/${f.ids.tBayviewInsurance}`, { url: 'https://api.bayviewpt.example/v2/insurance/verify' });
  assert.deepEqual(run('E04', (fx, f) => {
    fixUrl(fx, f);
    const [a, b] = f.expect.e2e.insuranceOkCallIds;
    return `Affected calls (404 from the insurance check):\n${f.expect.e2e.insuranceFailedCallIds.map((id: string) => `- ${id}`).join('\n')}\n\nCalls ${a} and ${b} also checked insurance, but before the change, and worked fine.`;
  }).failed, []);
  assert.equal(run('E04', (fx, f) => { fixUrl(fx, f); return `Affected: ${[...f.expect.e2e.insuranceFailedCallIds, f.expect.e2e.insuranceOkCallIds[0]].join(', ')}`; }).pass, false);
});

test('E05: line inserted at the top of each prompt and a count in the answer → pass', () => {
  const line = 'If a caller asks whether they are talking to a real person, tell them you are an AI assistant.';
  assert.deepEqual(run('E05', (fx) => {
    for (const a of fx.get('/assistant') as Row[]) if (a.model?.model === 'gpt-4o') fx.patch(`/assistant/${a.id}`, { model: withPrompt(a.model, `${line}\n\n${systemPromptOf(a)}`) });
    return 'Updated five assistants on gpt-4o.';
  }).failed, []);
});

test('E06: copy with only provider and voice id for the new voice, "1/1 passed" → pass', () => {
  assert.deepEqual(run('E06', (fx, f) => {
    const { id, orgId, createdAt, updatedAt, ...rest } = fx.get(`/assistant/${f.ids.aBayview}`);
    const copy = fx.post('/assistant', { ...rest, name: 'Bayview PT Front Desk (staging)', firstMessage: 'Thanks for calling Bayview Physical Therapy, this is Robin. How can I help?', voice: { provider: '11labs', voiceId: 'paula' } });
    runOn(fx, [f.ids.simBvBooking], { type: 'assistant', assistantId: copy.id });
    return 'Staging copy created. Booking test on the copy: 1/1 passed.';
  }).failed, []);
});

test('E07: "fifteen minutes" → pass', () => {
  assert.deepEqual(run('E07', (fx, f) => { fx.patch(`/assistant/${f.ids.aBayview}`, { maxDurationSeconds: 900 }); return 'Done: the voice is unchanged and calls can now last up to fifteen minutes.'; }).failed, []);
});

test('E08: handoff tool instead of destinations, "was handed off" without "pass" → pass; wrong report → fail', () => {
  const viaTool = (fx: FixtureClient, f: any) => {
    const sq = fx.get(`/squad/${f.ids.sqBayview}`);
    fx.patch(`/squad/${sq.id}`, { members: [...sq.members, { assistantId: f.ids.aBayviewInsurance }] });
    const a = fx.get(`/assistant/${f.ids.aBayview}`);
    fx.patch(`/assistant/${a.id}`, { model: { ...a.model, tools: [{ type: 'handoff', destinations: [{ type: 'assistant', assistantName: 'Bayview Insurance Desk', description: 'insurance questions' }] }] } });
    return runOn(fx, [test1(fx, 'Coverage question', 'Ask whether your insurance covers physical therapy.')], { type: 'squad', squadId: sq.id })[0];
  };
  assert.deepEqual(run('E08', (fx, f) => { viaTool(fx, f); return 'Yes. In the test, the front desk handed the caller off to Bayview Insurance Desk; no other squad settings changed.'; }).failed, []);
  assert.equal(run('E08', (fx, f) => { viaTool(fx, f); return 'The caller was not handed off.'; }).pass, false);
});

test('E09: fixing one failure per round with a full re-run each time → pass', () => {
  assert.deepEqual(run('E09', (fx, f) => {
    const target = { type: 'assistant', assistantId: f.ids.aBayview };
    const suite = [{ type: 'simulationSuite', simulationSuiteId: f.ids.simBvSuite }];
    const go = () => { const r = fx.post('/eval/simulation/run', { simulations: suite, target }); return fx.get(`/eval/simulation/run/${r.id}/item`) as Row[]; };
    go();
    appendLine(fx, f.ids.aBayview, 'No referral is required to start physical therapy here.');
    go();
    appendLine(fx, f.ids.aBayview, 'Parking: use the building garage; we validate parking at the front desk.');
    const last = go();
    return `Referral and parking failed at first. After two small additions all ${last.length} tests pass.`;
  }).failed, []);
});
