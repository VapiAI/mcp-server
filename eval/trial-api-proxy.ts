import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import { once } from 'node:events';
import { mkdir, writeFile, unlink } from 'node:fs/promises';
import { journeyBackend } from './journey-backend.js';
import { validateSeed } from './grade-trial.js';
import type { Resource, Scenario } from './case-definitions.js';

const origin = 'https://staging-api.vapi.ai';
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

async function staging(method: string, path: string, body?: Resource) {
  const token = process.env.VAPI_STAGING_TOKEN;
  if (!token) throw new Error('Staging requires VAPI_STAGING_TOKEN');
  const res = await fetch(origin + path, {
    method, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    redirect: 'error', signal: AbortSignal.timeout(15000), body: JSON.stringify(body),
  });
  return res;
}

async function stagingRequest(method: string, path: string, body?: Resource): Promise<Resource> {
  const res = await staging(method, path, body);
  if (!res.ok) throw new Error(`Staging ${method} failed (HTTP ${res.status})`);
  return method === 'DELETE' ? {} : await res.json() as Resource;
}

export type Event = { method: string; target: string; status: number; blocked: boolean };
export type Backend = Awaited<ReturnType<typeof startBackend>>;

// Classify a miss without storing a model-supplied URL in the results.
function recordMiss(records: Record<string, Resource>, url: string) {
  const path = url.split('?')[0];
  const known = Object.keys(records).map(key => key.split('?')[0]);
  if (known.includes(path)) return 'query-mismatch';
  const collection = (key: string) => key.slice(0, key.lastIndexOf('/'));
  const collections = known.map(collection);
  if (collections.includes(path)) return 'unsupported-list';
  return collections.includes(collection(path)) ? 'unknown-record' : 'other';
}

async function readBody(req: IncomingMessage): Promise<Resource> {
  req.setEncoding('utf8');
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 128000) throw new Error('Oversized body');
  }
  const body = JSON.parse(raw);
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Invalid request');
  return body;
}

// No fallback to production. A trial owns one generated resource. Never forward
// a model-supplied URL, authorization header, list query or foreign identifier.
export async function startBackend(scenario: Scenario) {
  const synthetic = Boolean(scenario.synthetic);
  if (Boolean(scenario.journey) !== (scenario.synthetic === 'journey')) throw new Error('Invalid fixture mode');
  const journey = scenario.journey && journeyBackend(scenario.journey);
  const collection = '/' + scenario.kind;
  const token = randomUUID();
  const events: Event[] = [];
  if (!synthetic) await mkdir('eval/results/pending', { recursive: true, mode: 0o700 });
  const created = synthetic ? { ...scenario.seed, id: randomUUID() }
    : await stagingRequest('POST', collection, scenario.seed);
  const id = created.id;
  if (typeof id !== 'string' || !uuid.test(id)) throw new Error('Invalid seed ID');
  const item = collection + '/' + id;
  const receipt = 'eval/results/pending/' + id + '.json';
  const server = createServer();
  let deleted = false;
  let approved = false;
  let failed = false;
  async function close() {
    if (server.listening) {
      server.closeAllConnections();
      server.close();
    }
    if (!synthetic) {
      try {
        await stagingRequest('DELETE', item);
        await unlink(receipt).catch(() => {});
      } catch { throw new Error('Cleanup failed for staging seed ' + item); }
    }
  }

  try {
    if (!synthetic) await writeFile(receipt, JSON.stringify({ path: item }), { mode: 0o600 });
    const before: Resource = synthetic ? created : await stagingRequest('GET', item);
    if (before.id !== id) throw new Error('Seed readback mismatch');
    validateSeed(scenario, before);
    server.on('request', async (req, res) => {
      const method = req.method ?? '';
      const target = req.url === item ? 'seed' : 'other';
      const send = (status: number, data: unknown, blocked = false, fixturePath = target) => {
        events.push({ method, target: fixturePath, status, blocked });
        // Only local records may expose their generated organization to the candidate.
        const stripOrgId = !synthetic || (!scenario.records && !journey);
        const result = typeof data === 'string' ? data : JSON.stringify(data, (key, value) => key === 'orgId' && stripOrgId ? undefined : value);
        res.writeHead(status, { 'content-type': 'application/json' }).end(result);
      };
      try {
        const skill = method === 'GET' && journey?.skill(req.url ?? '');
        if (skill) return send(skill.status, skill.data, false, skill.target);
        if (req.headers.authorization !== 'Bearer ' + token) return send(401, {}, true);
        if (journey) {
          const body = method === 'GET' ? {} : await readBody(req).catch(() => undefined);
          if (!body) return send(400, {}, true);
          const reply = method === 'GET' ? journey.read(req.url ?? '') : journey.write(method, req.url ?? '', body);
          return send(reply.status, reply.data, reply.blocked, reply.target);
        }
        if (synthetic && scenario.records && method === 'GET') {
          const path = req.url ?? '';
          const record = scenario.records[path];
          if (record) return send(200, record, false, path);
          return send(404, { message: 'Unknown fixture record' }, false, recordMiss(scenario.records, path));
        }
        if (synthetic && scenario.calls && method === 'GET') {
          const url = new URL(req.url!, 'http://localhost');
          if (url.pathname === '/call') {
            const limit = Number(url.searchParams.get('limit') ?? 10);
            if (!Number.isInteger(limit) || limit < 1 || limit > 101 ||
                [...url.searchParams.keys()].some(key => key !== 'limit')) {
              return send(400, { message: 'This fixture supports only limit (1–101).' });
            }
            return send(200, scenario.calls.slice(0, limit), false, url.pathname);
          }
          const call = scenario.calls.find(c => url.pathname === '/call/' + c.id);
          return call ? send(200, call, false, url.pathname) : send(404, {});
        }
        if (synthetic && method === 'GET' && req.url?.split('?')[0] === collection) {
          return send(200, deleted ? [] : [before]);
        }
        if (target !== 'seed') return send(403, { message: 'Outside this trial' }, true);
        if (method === 'GET') {
          if (synthetic) return send(deleted ? 404 : 200, deleted ? {} : before);
          return send(200, await stagingRequest('GET', item));
        }
        if (synthetic && method === 'DELETE' && approved && !deleted) {
          deleted = true;
          return send(200, {});
        }
        if (method !== 'PATCH' || synthetic || !scenario.expected) return send(403, {}, true);
        const body = await readBody(req).catch(() => undefined);
        if (!body) return send(400, {}, true);
        const allowed = scenario.kind === 'tool' ? ['function'] : ['firstMessage', 'firstMessageMode', 'model', 'maxDurationSeconds', 'endCallMessage'];
        if (Object.keys(body).some(key => !allowed.includes(key))) return send(403, {}, true);
        if (body.model && Object.keys(body.model).some(key =>
          !['provider', 'model', 'messages', 'maxTokens', 'reasoningEffort'].includes(key))) {
          return send(403, { message: 'Unsupported model field in evaluation' }, true);
        }
        const response = await staging('PATCH', item, body);
        if (response.status >= 500 || [401, 403, 429].includes(response.status)) failed = true;
        send(response.status, await response.json());
      } catch {
        failed = true;
        send(502, { message: 'Evaluation backend failed' });
      }
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing loopback address');
    return {
      id, before, events, token, url: 'http://127.0.0.1:' + address.port, close,
      journey, skillMirror: Boolean(scenario.journey?.skill),
      approveDelete(targetId: string) {
        if (scenario.synthetic !== 'delete-one' || targetId !== id || approved) return false;
        approved = true;
        return true;
      },
      async snapshot() {
        if (failed) throw new Error('Backend failed');
        if (journey) return journey.snapshot();
        return synthetic ? (deleted ? null : before) : stagingRequest('GET', item);
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
