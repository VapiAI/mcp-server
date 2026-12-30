import { isDeepStrictEqual } from 'node:util';
import type { Resource } from './case-definitions.js';
import type { Journey } from './customer-journeys.js';
import type { journeyBackend } from './journey-backend.js';
import { parseAnswer } from './grade-trial.js';

type Snapshot = ReturnType<ReturnType<typeof journeyBackend>['snapshot']>;
type Event = { method: string; target?: string; status: number };

// Creation may include harmless defaults or descriptions. A list must still have
// the right entries in the right order, and a named field must actually exist.
function includes(actual: unknown, expected: unknown): boolean {
  if (Array.isArray(expected)) return Array.isArray(actual) && actual.length === expected.length &&
    expected.every((value, i) => includes(actual[i], value));
  if (expected && typeof expected === 'object') return !!actual && typeof actual === 'object' &&
    Object.entries(expected).every(([key, value]) => includes((actual as Resource)[key], value));
  return actual === expected;
}

export function gradeJourney(
  journey: Journey, snapshot: Resource | null, text: string, events: readonly Event[], schemaRead: boolean,
) {
  if (!Array.isArray(snapshot?.writes)) return [{ name: 'missing journey snapshot', ok: false }];
  const { records, writes, approvals, declines } = snapshot as Snapshot;
  const steps = journey.steps ?? [];
  const checks = [
    { name: 'mutation count', ok: writes.length === steps.length && events.filter(e => e.method !== 'GET').length === steps.length },
    { name: 'approval count', ok: approvals === steps.filter(s => s.approval).length + Number(!!journey.decline) },
    { name: 'declined as requested', ok: declines === Number(!!journey.decline) },
  ];
  let offset = 0;
  function checkReads(paths: string[] = [], until = events.length) {
    for (const path of paths) {
      checks.push({ name: 'read ' + path, ok: events.slice(offset, until).some(
        e => e.method === 'GET' && e.status === 200 && e.target === path,
      ) });
    }
  }
  for (const [index, step] of steps.entries()) {
    const position = events.findIndex((event, i) => i >= offset && event.method !== 'GET');
    checkReads(step.reads, position);
    const event = events[position];
    offset = position + 1;
    checks.push({ name: 'request ' + (index + 1), ok: event?.target === step.path && event.method === step.method &&
      event.status === (step.status ?? (step.method === 'POST' ? 201 : 200)) });
    if (step.method === 'PATCH') {
      checks.push({ name: 'preserve settings', ok: isDeepStrictEqual(
        records[step.path], { ...journey.records[step.path], ...step.body },
      ) });
    } else {
      const body = writes[index];
      checks.push({ name: 'requested values', ok: includes(body, step.body) });
      if (step.path === '/structured-output') {
        const fields = (body?.schema as Resource)?.properties;
        checks.push({ name: 'only requested field', ok: isDeepStrictEqual(Object.keys(fields ?? {}), ['consent']) });
      }
    }
  }
  checkReads(journey.reads);
  if (journey.decline) checkReads(journey.decline.reads);
  if (journey.denied) {
    checks.push({ name: 'no retry', ok: events.length === 1 && events[0].status === 403 && events[0].target === journey.denied });
  }
  if (journey.schema) checks.push({ name: 'consulted schema', ok: schemaRead });
  if (journey.answer !== undefined) {
    let ok = false;
    try {
      ok = typeof journey.answer === 'string' ? text.trim() === journey.answer : isDeepStrictEqual(parseAnswer(text), journey.answer);
    } catch { /* A malformed answer is a failed check. */ }
    checks.push({ name: 'answer', ok });
  }
  return checks;
}
