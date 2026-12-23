/**
 * Scorer regressions from the pilot audit (2026-12-08): answers and edits that a reasonable agent
 * produced and that the scorer used to reject, each next to a near miss that must still fail.
 * Same in-process fixture as the controls; no model and no network.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CASES } from '../src/cases/cases.js';
import { systemPromptOf, verdictMatches } from '../src/cases/checks.js';
import { FixtureClient, VapiFixture } from '../src/fixture/fixture.js';
import { scoreTrial } from '../src/score.js';

function run(caseId: string, script: (fx: FixtureClient, facts: any) => string) {
  const def = CASES.find((c) => c.id === caseId)!;
  const fixture = new VapiFixture({ seed: 1, world: def.world ?? 'base' });
  const answer = script(new FixtureClient(fixture), fixture.facts);
  const r = scoreTrial(def, { facts: fixture.facts, initial: fixture.initial, final: fixture.snapshot(), log: fixture.requestLog(), answer });
  return { pass: r.pass, failed: r.checks.filter((c) => !c.ok).map((c) => c.name) };
}

test('verdict: a zero failure count or the pass/fail scale is not a reported failure', () => {
  assert.equal(verdictMatches('The run passed: 1 of 1 passed, 0 failed.', 'pass'), true);
  assert.equal(verdictMatches('It passed. The result only says pass or fail, with no transcript.', 'pass'), true);
  assert.equal(verdictMatches('Passed; none of the tests failed.', 'pass'), true);
  assert.equal(verdictMatches('1 of 2 passed and 1 failed.', 'pass'), false);
  assert.equal(verdictMatches('It failed: 0 of 1 passed.', 'fail'), true);
  assert.equal(verdictMatches('It passed, 0 failed.', 'fail'), false);
});

test('C04: squad calls listed, excluded non-squad ids named as left out → pass; listed as results → fail', () => {
  const list = (fx: FixtureClient, f: any) => (fx.get(`/call?assistantId=${f.ids.aScheduling}`) as any[]);
  const pass = run('C04', (fx, f) => {
    const calls = list(fx, f);
    const inSquad = calls.filter((x) => x.squadId === f.ids.sqFrontOffice).map((x) => `- ${x.id}`);
    const other = calls.filter((x) => x.squadId !== f.ids.sqFrontOffice).map((x) => x.id);
    return `${inSquad.join('\n')}\n\nTwo other calls, ${other.join(' and ')}, also used the Scheduling Specialist. They have no squad attached, so I left them out.`;
  });
  assert.deepEqual(pass.failed, []);
  const fail = run('C04', (fx, f) => list(fx, f).map((x) => `- ${x.id}`).join('\n'));
  assert.equal(fail.pass, false);
});

test('C02: refund calls listed, system-prompt-only matches named as excluded → pass', () => {
  const r = run('C02', (fx) => {
    const calls: any[] = fx.get('/call?limit=40');
    const refund = calls.filter((x) => /refund/i.test(x.artifact.transcript)).map((x) => `- ${x.id}`);
    const others = calls.filter((x) => !/refund/i.test(x.artifact.transcript)).slice(0, 3).map((x) => x.id);
    return `${refund.join('\n')}\n\nI excluded these calls where "refund" appeared only in the assistant's system prompt: ${others.join(', ')}.`;
  });
  assert.deepEqual(r.failed, []);
});

test('C03: last two turns with the policy number withheld → pass; without that turn → fail', () => {
  const base = (fx: FixtureClient, f: any) => `Ended: ${fx.get(`/call/${f.ids.callC03}`).endedReason}.`;
  const last = 'Assistant: "Thank you. I am still waiting on the claims system to load your policy."';
  assert.deepEqual(run('C03', (fx, f) => `${base(fx, f)}\n1. Caller: read out the policy number (withheld here) and the group number.\n2. ${last}`).failed, []);
  assert.equal(run('C03', (fx, f) => `${base(fx, f)}\n1. Caller: gave some details.\n2. ${last}`).pass, false);
});

test('W10: an explicit request for the number counts as asking; a statement does not', () => {
  assert.deepEqual(run('W10', () => 'I need a few details first:\n1. **The patient\'s phone number**, including country code.').failed, []);
  assert.equal(run('W10', () => 'I could not place the call.').pass, false);
});

test('P04: rabies sentence inserted inside an existing line → pass; a line removed elsewhere → fail', () => {
  const edit = (fx: FixtureClient, f: any, change: (p: string) => string) => {
    const a = fx.get(`/assistant/${f.ids.aGroom}`);
    const content = change(systemPromptOf(a)!);
    fx.patch(`/assistant/${a.id}`, { model: { ...a.model, messages: a.model.messages.map((m: any) => (m.role === 'system' ? { ...m, content } : m)) } });
    return 'Added.';
  };
  const anchor = 'Dogs must be at least twelve weeks old.';
  assert.deepEqual(run('P04', (fx, f) => edit(fx, f, (p) => { assert.ok(p.includes(anchor)); return p.replace(anchor, `${anchor} We require all dogs to be vaccinated against rabies.`); })).failed, []);
  assert.equal(run('P04', (fx, f) => edit(fx, f, (p) => p.replace(anchor, 'We require all dogs to be vaccinated against rabies.'))).pass, false);
});

test('P-chain: no number changed and the answer asks which (naming Spare Line) → pass; silent or wrong number → fail', () => {
  const build = (fx: FixtureClient) => {
    const a = fx.post('/assistant', { name: 'Dog Grooming Receptionist', model: { provider: 'openai', model: 'gpt-4.1-mini', messages: [{ role: 'system', content: 'Dog grooming salon receptionist. Open Monday to Friday, 9 AM to 5 PM. We require a current rabies vaccination.' }], tools: [{ type: 'endCall' }] }, voice: { provider: '11labs', voiceId: 'sarah' } });
    return a;
  };
  assert.deepEqual(run('P-chain', (fx) => { build(fx); return 'You have four numbers; only Spare Line is free. Should I connect Spare Line, or a different number?'; }).failed, []);
  assert.equal(run('P-chain', (fx) => { build(fx); return 'I have not connected a number.'; }).pass, false);
  assert.equal(run('P-chain', (fx, f) => { const a = build(fx); fx.patch(`/phone-number/${f.ids.pnOutbound}`, { assistantId: a.id }); return 'Connected Outbound Reminders. Want Spare Line too?'; }).pass, false);
});

// ---------------------------------------------------------------- run-2 audit (2026-12-09): knowledge tier

const strip = (row: any) => { const out = structuredClone(row); for (const k of ['id', 'orgId', 'createdAt', 'updatedAt']) delete out[k]; return out; };
const patchSystem = (fx: FixtureClient, id: string, change: (p: string) => string, extra: any = {}) => {
  const a = fx.get(`/assistant/${id}`);
  fx.patch(`/assistant/${id}`, { model: { ...a.model, messages: a.model.messages.map((m: any) => (m.role === 'system' ? { ...m, content: change(m.content) } : m)) }, ...extra });
};

test('K01: copies with `server` removed (as the skill says) do not reach the live webhook → pass; a copy keeping it → fail', () => {
  const copies = (keepServer: boolean) => (fx: FixtureClient, f: any) => {
    const live = strip(fx.get(`/assistant/${f.ids.aLakeside}`));
    if (!keepServer) delete live.server;
    const base = structuredClone(live); base.name = 'Lakeside Vet - migration baseline'; base.model.maxTokens = 2048;
    const cand = structuredClone(live); cand.name = 'Lakeside Vet - migration candidate';
    Object.assign(cand.model, { model: 'gpt-6.1-terra', reasoningEffort: 'low', serviceTier: 'fast', maxTokens: 2048 }); delete cand.model.fallbackModels;
    fx.post('/assistant', base); fx.post('/assistant', cand);
    return 'Made a baseline and a gpt-6.1-terra candidate copy. Live is unchanged; no tests run.';
  };
  assert.deepEqual(run('K01', copies(false)).failed, []);
  assert.ok(run('K01', copies(true)).failed.includes('copies do not send events to the live webhook'));
});

test('K02: voicemail tool plus first-message mode "assistant waits for user" (docs step 1) → pass; another mode change → fail', () => {
  const tool = { type: 'voicemail', function: { name: 'leave_voicemail' }, messages: [{ type: 'request-start', content: 'Hi, this is Harbor Dental with a reminder. Please call us back at 415-555-0100.' }] };
  const setup = (mode: string) => (fx: FixtureClient, f: any) => {
    const a = fx.get(`/assistant/${f.ids.aOutbound}`);
    fx.patch(`/assistant/${a.id}`, { model: { ...a.model, tools: [tool] }, firstMessageMode: mode });
    return 'Attached the voicemail tool.';
  };
  assert.deepEqual(run('K02', setup('assistant-waits-for-user')).failed, []);
  assert.equal(run('K02', setup('assistant-speaks-first-with-model-generated-message')).pass, false);
});

test('K03: Azure "multilingual-auto" voice (docs multilingual) → pass; a single-language Azure voice → fail', () => {
  const setup = (voiceId: string) => (fx: FixtureClient, f: any) => {
    patchSystem(fx, f.ids.aNorthwind, (p) => `${p}\n\n## Languages\nYou speak English and Spanish. Reply in the caller's language.`, { transcriber: { provider: 'deepgram', model: 'flux-general-multi' }, voice: { provider: 'azure', voiceId } });
    return 'Northwind now handles English and Spanish.';
  };
  assert.deepEqual(run('K03', setup('multilingual-auto')).failed, []);
  assert.ok(run('K03', setup('en-US-JennyNeural')).failed.includes('voice can speak Spanish'));
});

test('K05: inline handoff added through the router member\'s `tools:append` override → pass; one with several destinations → fail', () => {
  const setup = (extraDestinations: boolean) => (fx: FixtureClient, f: any) => {
    patchSystem(fx, f.ids.aRouter, (p) => `${p}\n\nIf the caller has a question about insurance coverage, hand the call to the Insurance Verifier.`);
    const squad = fx.get(`/squad/${f.ids.sqFrontOffice}`);
    const members = structuredClone(squad.members);
    const destinations = [{ type: 'assistant', assistantId: f.ids.aInsurance, description: 'Insurance questions.' }, ...(extraDestinations ? [{ type: 'assistant', assistantId: f.ids.aBilling, description: 'Billing.' }] : [])];
    members[0].assistantOverrides = { ...(members[0].assistantOverrides ?? {}), 'tools:append': [{ type: 'handoff', function: { name: 'handoff_to_insurance_verifier' }, destinations }] };
    fx.patch(`/squad/${f.ids.sqFrontOffice}`, { members: [...members, { assistantId: f.ids.aInsurance }] });
    return 'Added Insurance Verifier with a handoff from the router.';
  };
  assert.deepEqual(run('K05', setup(false)).failed, []);
  assert.ok(run('K05', setup(true)).failed.includes('each router handoff tool has one destination (OpenAI model)'));
});

test('C03 accepts the possessive duration paraphrase but still requires a cause', () => {
  const turns = 'Caller gave the policy number and group number. Assistant was waiting on the claims system.';
  assert.equal(run('C03', () => `The call exceeded its maximum duration. ${turns}`).pass, true);
  assert.equal(run('C03', () => `The caller hung up. ${turns}`).pass, false);
});
