// Result cache: resultId -> data for 5 minutes. The request behind each resultId is kept
// for the life of the process so a follow-up after expiry re-fetches instead of failing.
import crypto from 'node:crypto';

export interface StoredRequest {
  opId: string;
  pathParams: Record<string, string>;
  query: Record<string, unknown>;
  body?: unknown;
}

export interface Entry {
  id: string;
  request?: StoredRequest;   // undefined when the result cannot be re-fetched (write responses w/o a getter)
  data: any;
  items?: any[];             // list results
  total?: number;            // API-reported total, when known
  nextPage?: number;         // upstream page number still to fetch
  fetchedAt: number;
  /** Docs/skills results: the mode, and the field shown in chunks of `chunk` characters (or by size). */
  knowledge?: { mode: string; field?: string; chunk?: number };
}

export class ResultCache {
  private data = new Map<string, Entry>();
  private requests = new Map<string, StoredRequest | undefined>();
  constructor(private ttlMs: number) {}

  newId() { return 'r_' + crypto.randomBytes(4).toString('hex'); }

  put(e: Entry) { this.data.set(e.id, e); this.requests.set(e.id, e.request); }

  /** Fresh entry, or { expired, request } when it must be re-fetched. */
  get(id: string): { entry?: Entry; request?: StoredRequest; known: boolean } {
    const e = this.data.get(id);
    if (e && Date.now() - e.fetchedAt < this.ttlMs) return { entry: e, known: true };
    if (e) this.data.delete(id);
    return { request: this.requests.get(id), known: this.requests.has(id) };
  }

  /** Writes change upstream state: drop cached data (requests stay, so ids re-fetch). */
  invalidate() { this.data.clear(); }
}
