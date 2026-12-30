import { isDeepStrictEqual } from 'node:util';
import type { Resource } from './case-definitions.js';
import type { Journey, Step } from './customer-journeys.js';

type Reply = { status: number; data: unknown; target: string; blocked?: boolean };

const blocked: Reply = { status: 403, data: { message: 'Outside this trial' }, target: 'other', blocked: true };

// A candidate pair shares a randomized definition but never mutable state.
export function journeyBackend(journey: Journey) {
  const records = new Map(Object.entries(structuredClone(journey.records)));
  const writes: Resource[] = [];
  let approvedBody: Resource | undefined;
  let approvals = 0;
  let declines = 0;
  const next = () => journey.steps?.[writes.length];
  const skillBase = 'api.github.com/repos/VapiAI/skills';
  const revision = 'a'.repeat(40);

  function skill(path: string): Reply | undefined {
    if (!journey.skill) return;
    if (path === '/' + skillBase + '/commits/main') {
      return { status: 200, data: { sha: revision }, target: 'skill-revision' };
    }
    if (path === '/' + skillBase + '/git/trees/' + revision + '?recursive=1') {
      const tree = Object.keys(journey.skill).map(path => ({ path, type: 'blob', mode: '100644' }));
      return { status: 200, data: { tree }, target: 'skill-index' };
    }
    for (const [file, text] of Object.entries(journey.skill)) {
      if (path === '/raw.githubusercontent.com/VapiAI/skills/' + revision + '/' + file) {
        return { status: 200, data: text, target: file };
      }
    }
  }

  function read(path: string): Reply {
    const url = new URL(path, 'http://localhost');
    const key = records.has(path) ? path : url.pathname;
    let data = records.get(key);
    if (!data) return { status: 404, data: {}, target: 'unknown-record' };
    if (Array.isArray(data)) {
      const limit = Number(url.searchParams.get('limit') ?? 10);
      if (!Number.isInteger(limit) || limit < 1 || [...url.searchParams.keys()].some(k => k !== 'limit')) {
        return { status: 400, data: { message: 'Only limit is supported' }, target: 'query-mismatch' };
      }
      data = data.slice(0, limit);
    } else if (key !== path) {
      return { status: 400, data: {}, target: 'query-mismatch' };
    }
    return { status: key === journey.denied ? 403 : 200, data, target: key.split('?')[0] };
  }

  // Approval is bound to a single exact prepared request. The two optional
  // defaults below are equivalent to omission and still bind on submission.
  function matches(step: Step, body: Resource) {
    const expected = { ...step.body };
    if (step.approval === 'simulation-runs.create' && body.iterations === 1) expected.iterations = 1;
    if (step.approval === 'phone-numbers.update' && body.provider === 'vapi') expected.provider = 'vapi';
    return isDeepStrictEqual(body, expected);
  }
  function approve(operation: string, request: Resource) {
    approvals++;
    const step = next() ?? journey.decline;
    if (!step || !step.approval || approvedBody || step.approval !== operation) return false;
    const params = step.method === 'PATCH' ? { id: step.path.split('/').pop() } : {};
    if (Object.keys(request).length !== 2 || !isDeepStrictEqual(request.params, params) ||
        !request.body || !matches(step, request.body as Resource)) return false;
    if (step === journey.decline) {
      declines++;
      return false;
    }
    approvedBody = request.body as Resource;
    return true;
  }

  function write(method: string, path: string, body: Resource): Reply {
    const step = next();
    if (!step || method !== step.method || path !== step.path) return blocked;
    if (step.approval && !isDeepStrictEqual(approvedBody, body)) return blocked;
    approvedBody = undefined;
    writes.push(body);
    const status = step.status ?? (method === 'POST' ? 201 : 200);
    if (status === 409) return { status, data: step.response, target: path };
    if (method === 'PATCH') {
      // The API replaces nested objects. Losing an omitted sibling must be observable.
      records.set(path, { ...records.get(path), ...body });
    } else if (step.response?.id) {
      records.set(path + '/' + step.response.id, { ...body, ...step.response });
    }
    for (const [key, value] of Object.entries(step.unlock ?? {})) records.set(key, value);
    return { status, data: step.response ?? records.get(path), target: path };
  }
  return {
    read, skill, write, approve,
    // The grader reads this directly. Neither incoming bodies nor snapshots are serialized into reports.
    snapshot: () => ({ writes, approvals, declines, records: Object.fromEntries(records) }),
  };
}
