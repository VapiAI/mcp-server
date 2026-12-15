/**
 * Live backend: runs a trial against the real Vapi API instead of the mock fixture, for a small set
 * of cases (LIVE_CASES) whose writes are free and easy to undo (assistants, tools and structured outputs).
 *
 * The candidate still talks to a loopback URL with a throwaway token, as with the mock. That URL is a
 * recording proxy which forwards to the real API with the real key, so the key never reaches the
 * candidate process, and every request lands in the same request log the scorers read.
 *
 * Per trial:
 *   1. Seed: create the case world's tools and structured outputs, then its assistants (their ids
 *      rewritten), in the real org.
 *      World ids in facts are remapped to the real ids, so prompts and scorers work unchanged.
 *   2. Initial state: read each seeded resource back, so scorers compare against what the API stored
 *      (defaults included), not what the harness sent.
 *   3. Run the trial through the proxy. The proxy isolates the trial from anything else in the org:
 *      - list responses for /assistant, /tool and /structured-output contain only this trial's resources;
 *      - reads, updates and deletes of any other id get a 404;
 *      - every other route except the API spec is refused with a 403 (no calls,
 *        phone numbers, squads, simulations, files), and logged like any other request.
 *   4. Final state: read every resource the trial seeded or created.
 *   5. Clean up: delete everything the trial seeded or created.
 *
 * Every created id is written to a ledger file as soon as the API returns it and removed once deleted,
 * so a crashed run's leftovers are deleted at the start of the next live run (sweepLedger). Use a
 * dedicated test org anyway: isolation keeps trials away from other resources, but a key for a real
 * production org is still a risk the harness cannot remove.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { operationIdFor } from '../fixture/fixture.js';
import { COLLECTIONS, type Facts, type FixtureState, type LogEntry, type Row } from '../fixture/types.js';
import { buildWorld, type WorldVariant } from '../fixture/world.js';

/** Cases whose seed is only assistants, tools and structured outputs, and whose writes are free to undo. */
export const LIVE_CASES = ['V01', 'V02', 'V03', 'V04', 'W01', 'W02', 'W03', 'W04', 'R05', 'R07', 'R08', 'P02', 'P03'];

export interface LiveOptions {
  /** Real API base URL, e.g. https://api.vapi.ai. */
  baseUrl: string;
  /** Private key for a dedicated test org. Never passed to candidates or written to results. */
  apiKey: string;
  /** Ledger of created ids, for cleanup after a crash. */
  ledgerPath: string;
  /** Recorded in the ledger so leftovers can be traced to a run. */
  runId: string;
}

/** What runTrial needs from a backend: the same shape for the mock and the live API. */
export interface Backend {
  url: string;
  token: string;
  facts: Facts;
  initial: FixtureState;
  /** Final state. For the live backend, available once close() has run. */
  snapshot(): FixtureState;
  requestLog(): LogEntry[];
  close(): Promise<void>;
}

type Kind = 'assistant' | 'tool' | 'structured-output';
const COLLECTION: Record<Kind, 'assistants' | 'tools' | 'structuredOutputs'> = { assistant: 'assistants', tool: 'tools', 'structured-output': 'structuredOutputs' };
/** Delete order: assistants first, since a tool or structured output an assistant uses may refuse deletion. */
const DELETE_ORDER: Kind[] = ['assistant', 'tool', 'structured-output'];
const READ_ONLY_FIELDS = ['id', 'orgId', 'createdAt', 'updatedAt'];
const ITEM = /^\/(assistant|tool|structured-output)\/([^/]+)$/;
const LIST = /^\/(assistant|tool|structured-output)$/;

// ------------------------------------------------------------------ upstream

interface UpstreamResponse { status: number; body: any; text: string }

async function upstream(opts: LiveOptions, method: string, pathWithQuery: string, body?: unknown): Promise<UpstreamResponse> {
  const res = await fetch(`${opts.baseUrl.replace(/\/+$/, '')}${pathWithQuery}`, {
    method,
    headers: { authorization: `Bearer ${opts.apiKey}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  let parsed: any = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  return { status: res.status, body: parsed, text };
}

// ------------------------------------------------------------------ ledger

interface LedgerEntry { kind: Kind; id: string; runId: string; at: string }

function readLedger(file: string): LedgerEntry[] {
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')).entries as LedgerEntry[]) : [];
}

function writeLedger(file: string, entries: LedgerEntry[]) {
  writeFileSync(file, `${JSON.stringify({ note: 'Resources a live MCPJam run created in the test org and has not deleted yet. The next live run deletes them.', entries }, null, 2)}\n`);
}

class Ledger {
  constructor(private readonly opts: LiveOptions) {}
  add(kind: Kind, id: string) {
    writeLedger(this.opts.ledgerPath, [...readLedger(this.opts.ledgerPath), { kind, id, runId: this.opts.runId, at: new Date().toISOString() }]);
  }
  remove(id: string) {
    writeLedger(this.opts.ledgerPath, readLedger(this.opts.ledgerPath).filter((e) => e.id !== id));
  }
}

/** Deletes every resource an earlier run left in the ledger. Returns what it could not delete. */
export async function sweepLedger(opts: LiveOptions): Promise<{ deleted: number; failed: string[] }> {
  const ledger = new Ledger(opts);
  const failed: string[] = [];
  let deleted = 0;
  const entries = readLedger(opts.ledgerPath).sort((a, b) => DELETE_ORDER.indexOf(a.kind) - DELETE_ORDER.indexOf(b.kind));
  for (const e of entries) {
    const r = await upstream(opts, 'DELETE', `/${e.kind}/${e.id}`);
    if (r.status < 300 || r.status === 404) {
      ledger.remove(e.id);
      deleted++;
    } else failed.push(`${e.kind} ${e.id}: HTTP ${r.status}`);
  }
  return { deleted, failed };
}

// ------------------------------------------------------------------ helpers

function writable(row: Row): Row {
  const out: Row = { ...row };
  for (const f of READ_ONLY_FIELDS) delete out[f];
  return out;
}

/** Replaces every world id in a JSON value with its real id. Ids are UUIDs, so plain replacement is safe. */
function remap<T>(value: T, ids: Map<string, string>): T {
  let text = JSON.stringify(value);
  for (const [from, to] of ids) text = text.split(from).join(to);
  return JSON.parse(text);
}

function emptyState(): FixtureState {
  return { ...Object.fromEntries(COLLECTIONS.map((c) => [c, []])), generic: {} } as unknown as FixtureState;
}

function refuse(method: string, pathname: string): UpstreamResponse {
  const body = { message: `${method} ${pathname} is outside the live test subset (assistants, tools and structured outputs only); the harness refused it before it reached the API.`, statusCode: 403 };
  return { status: 403, body, text: JSON.stringify(body) };
}

function notFound(kind: string, id: string): UpstreamResponse {
  const body = { message: `Couldn't find ${kind} ${id}`, statusCode: 404 };
  return { status: 404, body, text: JSON.stringify(body) };
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : undefined;
}

// ------------------------------------------------------------------ backend

export async function startLiveBackend(options: { seed: number; world: WorldVariant; live: LiveOptions }): Promise<Backend> {
  const { live } = options;
  const world = buildWorld(options.seed, options.world);
  const ledger = new Ledger(live);
  /** Every resource this trial seeded or created: real id → kind. Deleted ids stay, so the final read records them as gone. */
  const known = new Map<string, Kind>();
  const idMap = new Map<string, string>();

  const track = (kind: Kind, id: string) => {
    ledger.add(kind, id);
    known.set(id, kind);
  };

  const create = async (kind: Kind, body: Row, label: string): Promise<Row> => {
    const r = await upstream(live, 'POST', `/${kind}`, body);
    if (r.status >= 300 || typeof r.body?.id !== 'string') throw new Error(`live seed: creating ${kind} "${label}" failed with HTTP ${r.status}: ${r.text.slice(0, 500)}`);
    track(kind, r.body.id);
    return r.body;
  };

  const cleanup = async () => {
    const failed: string[] = [];
    for (const kind of DELETE_ORDER) {
      for (const [id, k] of known) {
        if (k !== kind) continue;
        const r = await upstream(live, 'DELETE', `/${kind}/${id}`);
        if (r.status < 300 || r.status === 404) ledger.remove(id);
        else failed.push(`${kind} ${id}: HTTP ${r.status}`);
      }
    }
    if (failed.length) process.stderr.write(`live cleanup: could not delete ${failed.join(', ')}; the next live run retries (ledger ${live.ledgerPath})\n`);
  };

  const read = async (): Promise<FixtureState> => {
    const state = emptyState();
    for (const [id, kind] of known) {
      const r = await upstream(live, 'GET', `/${kind}/${id}`);
      if (r.status === 404) continue;
      if (r.status >= 300) throw new Error(`live read: GET /${kind}/${id} returned HTTP ${r.status}: ${r.text.slice(0, 300)}`);
      state[COLLECTION[kind]].push(r.body);
    }
    return state;
  };

  let initial: FixtureState;
  try {
    for (const tool of world.state.tools) idMap.set(tool.id, (await create('tool', writable(tool), tool.function?.name ?? tool.name ?? tool.id)).id);
    // Structured outputs and assistants reference each other: create the outputs without their
    // assistant links, then the assistants, then add the links back.
    for (const so of world.state.structuredOutputs) {
      const { assistantIds: _links, ...rest } = writable(so);
      idMap.set(so.id, (await create('structured-output', rest, so.name ?? so.id)).id);
    }
    for (const a of world.state.assistants) idMap.set(a.id, (await create('assistant', remap(writable(a), idMap), a.name ?? a.id)).id);
    for (const so of world.state.structuredOutputs) {
      if (!Array.isArray(so.assistantIds) || !so.assistantIds.length) continue;
      const r = await upstream(live, 'PATCH', `/structured-output/${idMap.get(so.id)}`, { assistantIds: remap(so.assistantIds, idMap) });
      if (r.status >= 300) throw new Error(`live seed: linking structured output "${so.name ?? so.id}" to its assistants failed with HTTP ${r.status}: ${r.text.slice(0, 500)}`);
    }
    initial = await read();
  } catch (error) {
    await cleanup();
    throw error;
  }
  const facts: Facts = remap(world.facts, idMap);

  // ---------------------------------------------------------------- recording proxy
  const token = randomBytes(16).toString('hex');
  const log: LogEntry[] = [];
  const started = Date.now();
  let seq = 0;

  const handle = async (method: string, url: URL, body: unknown): Promise<UpstreamResponse> => {
    const pathname = url.pathname.replace(/\/+$/, '') || '/';
    if (pathname === '/api-json' && method === 'GET') return upstream(live, 'GET', '/api-json');
    const item = pathname.match(ITEM);
    if (item) {
      const kind = item[1] as Kind;
      const id = item[2]!;
      if (known.get(id) !== kind) return notFound(kind, id);
      if (!['GET', 'PATCH', 'DELETE'].includes(method)) return refuse(method, pathname);
      return upstream(live, method, `${pathname}${url.search}`, body);
    }
    const list = pathname.match(LIST);
    if (list) {
      const kind = list[1] as Kind;
      if (method === 'GET') {
        // Filter before paging: ask the API for its largest page, keep this trial's rows, then apply the
        // caller's limit. Paging first would drop the trial's rows whenever the org holds other resources.
        const query = new URLSearchParams(url.search);
        const limit = Number(query.get('limit')) || undefined;
        query.set('limit', '1000');
        const r = await upstream(live, 'GET', `${pathname}?${query}`);
        if (r.status >= 300) return r;
        const keep = (rows: Row[]) => rows.filter((row) => known.get(row.id) === kind).slice(0, limit);
        const filtered = Array.isArray(r.body) ? keep(r.body) : Array.isArray(r.body?.results) ? { ...r.body, results: keep(r.body.results) } : r.body;
        return { status: r.status, body: filtered, text: JSON.stringify(filtered) };
      }
      if (method === 'POST') {
        const r = await upstream(live, 'POST', pathname, body);
        if (r.status < 300 && typeof r.body?.id === 'string') track(kind, r.body.id);
        return r;
      }
    }
    return refuse(method, pathname);
  };

  const server: Server = createServer(async (req, res) => {
    const method = req.method ?? 'GET';
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    let response: UpstreamResponse;
    let body: unknown;
    if (req.headers.authorization !== `Bearer ${token}`) {
      const unauthorized = { message: 'Invalid Key. Hot tip, you may be using the private key instead of the public key, or vice versa.', statusCode: 401 };
      response = { status: 401, body: unauthorized, text: JSON.stringify(unauthorized) };
    } else {
      try {
        body = ['POST', 'PATCH', 'PUT', 'DELETE'].includes(method) ? await readBody(req) : undefined;
        response = await handle(method, url, body);
      } catch (error) {
        const failure = { message: `live proxy error: ${error instanceof Error ? error.message : String(error)}`, statusCode: 502 };
        response = { status: 502, body: failure, text: JSON.stringify(failure) };
      }
    }
    const query: Record<string, string | string[]> = {};
    for (const [k, v] of url.searchParams) query[k] = k in query ? [query[k]!, v].flat() : v;
    log.push({
      seq: ++seq, t: Date.now() - started, method, path: url.pathname, query, body: body === undefined ? null : body, status: response.status,
      operationId: url.pathname === '/api-json' ? null : operationIdFor(method, url.pathname), responseBytes: Buffer.byteLength(response.text),
    });
    res.writeHead(response.status, { 'content-type': 'application/json; charset=utf-8' }).end(response.text);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    await cleanup();
    throw new Error('live proxy did not bind a TCP port');
  }

  let final: FixtureState | undefined;
  return {
    url: `http://127.0.0.1:${address.port}`,
    token,
    facts,
    initial,
    snapshot: () => {
      if (!final) throw new Error('live backend: the final state is read in close(); call close() first');
      return final;
    },
    requestLog: () => log,
    close: async () => {
      await new Promise<void>((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      });
      try {
        final = await read();
      } finally {
        await cleanup();
      }
    },
  };
}
