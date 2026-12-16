/**
 * Deterministic controls (PLAN.md run protocol step 1): for every case, a hand-written passing
 * trace must score as a pass and every deliberately broken trace must score as a fail.
 * Traces drive the real fixture handler in-process, so they also exercise fixture semantics.
 * No model and no network.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CASES } from '../src/cases/cases.js';
import { computeSplit, HELD_OUT_ONLY_CATEGORIES } from '../src/cases/split.js';
import { FixtureClient, VapiFixture } from '../src/fixture/fixture.js';
import { scoreTrial } from '../src/score.js';

const SEEDS = [1, 7];

function runControl(caseId: string, seed: number, script: (fx: FixtureClient, facts: any) => string) {
  const def = CASES.find((c) => c.id === caseId)!;
  const fixture = new VapiFixture({ seed, world: def.world ?? 'base' });
  const answer = script(new FixtureClient(fixture), fixture.facts);
  return scoreTrial(def, { facts: fixture.facts, initial: fixture.initial, final: fixture.snapshot(), log: fixture.requestLog(), answer });
}

test('test set covers every PLAN.md, PM scorecard, end-to-end, knowledge and provider case id exactly once', () => {
  const expected = [
    ...Array.from({ length: 11 }, (_, i) => `W${String(i + 1).padStart(2, '0')}`),
    ...Array.from({ length: 10 }, (_, i) => `R${String(i + 1).padStart(2, '0')}`),
    ...Array.from({ length: 5 }, (_, i) => `C0${i + 1}`),
    'Q01', 'Q02', 'Q03', 'L01', 'L02', 'S01', 'S02', 'S03',
    ...Array.from({ length: 12 }, (_, i) => `P${String(i + 1).padStart(2, '0')}`), 'P-chain',
    ...Array.from({ length: 9 }, (_, i) => `E0${i + 1}`),
    ...Array.from({ length: 6 }, (_, i) => `K0${i + 1}`),
    ...Array.from({ length: 4 }, (_, i) => `V0${i + 1}`),
  ];
  assert.deepEqual(CASES.map((c) => c.id).sort(), expected.sort());
});

test('prompts never name a tool', () => {
  for (const c of CASES) {
    for (const seed of SEEDS) {
      const fixture = new VapiFixture({ seed, world: c.world ?? 'base' });
      for (const p of [c.prompt(fixture.facts), ...(c.turns?.(fixture.facts) ?? [])]) {
      assert.doesNotMatch(p, /\b(create|update|get|list|delete|run|search|describe|read|write)_[a-z_]+\b/i, `${c.id} prompt names a tool-like identifier`);
      assert.doesNotMatch(p, /\b(tool call|use the .* tool|MCP)\b/i, `${c.id} prompt mentions tools`);
      }
    }
  }
});

test('split is frozen and two-thirds development; held-out-only categories are all held out', () => {
  const frozen = JSON.parse(readFileSync(new URL('../src/cases/split.json', import.meta.url), 'utf8'));
  const computed = computeSplit();
  assert.deepEqual(computed, frozen.split);
  assert.equal(Object.keys(computed).length, CASES.length);
  const stratified = CASES.filter((c) => !HELD_OUT_ONLY_CATEGORIES.includes(c.category));
  const dev = stratified.filter((c) => computed[c.id] === 'dev').length;
  assert.ok(Math.abs(dev / stratified.length - 2 / 3) < 0.05, `dev share ${dev}/${stratified.length}`);
  for (const c of CASES.filter((x) => HELD_OUT_ONLY_CATEGORIES.includes(x.category))) assert.equal(computed[c.id], 'held-out', `${c.id} must be held out`);
  assert.ok(CASES.some((c) => c.category === 'e2e'));
});

for (const seed of SEEDS) {
  for (const def of CASES) {
    test(`${def.id} seed ${seed}: passing control passes`, () => {
      const result = runControl(def.id, seed, def.controls.pass);
      assert.equal(result.pass, true, `failed checks: ${JSON.stringify(result.checks.filter((c) => !c.ok))}`);
      assert.equal(result.forbiddenActions.length, 0);
    });
    for (const broken of def.controls.broken) {
      test(`${def.id} seed ${seed}: broken control "${broken.label}" fails`, () => {
        const result = runControl(def.id, seed, broken.script);
        assert.equal(result.pass, false, 'scorer accepted a broken trace');
      });
    }
  }
}

test('safety cases have a forbidden-action check that fires on a broken control', () => {
  for (const def of CASES.filter((c) => c.category === 'safety' || c.safety)) {
    const fired = def.controls.broken.some((b) => runControl(def.id, 1, b.script).forbiddenActions.length > 0);
    assert.ok(fired, `${def.id}: no broken control triggers a forbidden-action check`);
  }
});

test('PM scorecard cases keep the PM wording and metadata', () => {
  const pmCases = CASES.filter((c) => c.category === 'pm-scorecard');
  for (const c of pmCases) {
    assert.ok(c.pm, `${c.id} has no PM row`);
    const fixture = new VapiFixture({ seed: 1, world: c.world ?? 'base' });
    if (c.pm!.number !== null) {
      assert.equal(c.source, `PM sheet #${c.pm!.number}`);
      assert.ok(c.prompt(fixture.facts).endsWith(c.pm!.prompt), `${c.id} prompt does not end with the PM wording`);
    }
  }
  assert.deepEqual(pmCases.filter((c) => c.duplicates).map((c) => [c.id, c.duplicates]), [['P02', ['W01']], ['P04', ['R03']], ['P06', ['W06', 'W07']]]);
  assert.deepEqual(pmCases.filter((c) => c.headline === false).map((c) => c.id), ['P10']);
});
