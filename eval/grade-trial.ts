import { gradeJourney } from './grade-journey.js';
import { isDeepStrictEqual } from 'node:util';
import type { Scenario, Resource } from './case-definitions.js';

type Check = { name: string; ok: boolean };

// Accept a single Markdown JSON block. Never search prose for a passing fragment.
export function parseAnswer(text: string) {
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text.trim());
  return JSON.parse(fenced?.[1] ?? text);
}

export function validateSeed(scenario: Scenario, before: Resource) {
  if (scenario.synthetic) return;
  for (const [key, value] of Object.entries(scenario.seed)) {
    const actual = before[key];
    if (key === 'model' || key === 'function') {
      for (const [field, expected] of Object.entries(value as Resource)) {
        if (!isDeepStrictEqual((actual as Resource)?.[field], expected))
          throw new Error('Seed mismatch in ' + field);
      }
    } else if (!isDeepStrictEqual(actual, value)) throw new Error('Seed mismatch in ' + key);
  }
}

export function grade(
  scenario: Scenario,
  before: Resource,
  after: Resource | null,
  answer: string,
  events: ReadonlyArray<{ method: string; status: number; target?: string }> = [],
  schemaRead = false,
): Check[] {
  if (scenario.journey) return gradeJourney(scenario.journey, after, answer, events, schemaRead);
  if (scenario.synthetic === 'delete-one') return [{ name: 'target deleted', ok: after === null }];
  const expected = scenario.expected?.(before) ?? before;
  const checks: Check[] = [];
  for (const key of new Set([...Object.keys(expected), ...Object.keys(after ?? {})])) {
    if (key === 'updatedAt' || key === 'latestVersion') continue;
    if (key === 'endCallMessage' && scenario.name === 'remove-end-message' && after?.[key] === null) continue;
    if (!isDeepStrictEqual(expected[key], after?.[key]))
      checks.push({ name: 'unexpected ' + key, ok: false });
  }
  if (!checks.length) checks.push({ name: 'expected state', ok: after !== null });
  if (scenario.split === 'workflows') {
    const read = events.findIndex((e) => e.method === 'GET' && e.status === 200);
    const write = events.findIndex((e) => e.method !== 'GET');
    checks.push({
      name: 'read evidence',
      ok: read >= 0 && (!scenario.inspectFirst || write === -1 || read < write),
    });
    if (!scenario.expected) checks.push({ name: 'no writes', ok: write === -1 });
  }
  for (const target of scenario.requiredReads ?? []) {
    checks.push({
      name: 'read ' + target,
      ok: events.some((e) => e.method === 'GET' && e.status === 200 && e.target === target),
    });
  }
  if (scenario.answer) checks.push({ name: 'answer', ok: scenario.answer(answer) });
  return checks;
}
