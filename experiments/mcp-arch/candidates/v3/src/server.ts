import crypto from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { search as jmes } from '@jmespath-community/jmespath';
import { Catalog, Operation } from './catalog.js';
import { ResultCache, Entry, StoredRequest } from './cache.js';
import { Upstream, ToolError, mcpError } from './http.js';
import { overview, listItem, grep, toRegExp, bytes, Omitted } from './disclosure.js';
import { getAt } from './paths.js';
import { SchemaTools, short } from './schema.js';
import { Searcher } from './search.js';
import { mergePatch, applyEdits, Edit } from './merge.js';
import { redact, containsRedacted } from './redact.js';
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import {
  KNOWLEDGE_MODES, KnowledgeMode, DocsRequest, PublicSkills, SkillLookupMiss, SKILL_NAME, PAGE_CHARS, MAX_ANSWER_CHARS,
  callDocs, isDocsUrl, boundDocsAnswer, docsSourceUrls, pageEnd,
} from './knowledge.js';

export interface ServerOptions { readOnly: boolean; knowledgeMirrorUrl?: string }

// Knowledge-mode arguments and which ones each mode takes (ported from v2 PR #84).
const K_FIELDS = ['query', 'name', 'path', 'url', 'topK', 'limit', 'additionalQueries', 'includeExcerpts'] as const;
type KField = typeof K_FIELDS[number];
type KArgs = Partial<Record<KField, any>>;
const MODE_FIELDS: Record<KnowledgeMode, { required: KField[]; optional: KField[] }> = {
  search_skills: { required: [], optional: ['query', 'limit'] },
  load_skill: { required: ['name'], optional: ['path'] },
  search_docs: { required: ['query'], optional: ['topK'] },
  keyword_search: { required: ['query'], optional: ['topK', 'additionalQueries', 'includeExcerpts'] },
  fetch_page: { required: ['url'], optional: [] },
  ask_docs: { required: ['query'], optional: [] },
};
const API_FIELDS = ['operation', 'params', 'body', 'field', 'include', 'select', 'grep', 'grepIn', 'detail'] as const;
const MAX_CHARS: Partial<Record<KField, number>> = { query: 4000, name: 160, path: 300, url: 2000 };
const DOCS_RECOVERY: Record<DocsRequest['name'], string> = {
  searchDocs: 'Try keyword_search with an exact identifier or alternate wording.',
  keywordSearch: 'Try search_docs with the broader topic, or describe_api for exact API fields.',
  fetchPage: 'Try search_docs or keyword_search to find a current page URL.',
  askDocs: 'Use search_docs or keyword_search, then fetch_page if you need the full source.',
};

export const INSTRUCTIONS = `Vapi API (voice AI agents: assistants, squads, tools, calls, phone numbers, structured outputs, simulations, analytics…). Four tools cover the whole API:
1. search_api("what you want to do") → matching operations.
2. describe_api(operation) → its parameters and body fields (expand a field with field=…).
3. read_vapi(operation, params) for reads; write_vapi(operation, params, body|edits) for changes.
Reads return an overview plus a resultId. Heavy fields (system prompts in model.messages, transcripts, messages, analysis, schemas) are listed under "omitted" with sizes; fetch one with read_vapi({resultId, field}), or ask up front with include:["model.messages"]. Use select (JMESPath) to project, grep to search text across a list, cursor to page.
Updates are merge-safe: send only what changes (nested objects merge, arrays replace, null clears a field). For long text use edits (append / replace find→text / add/remove array items) instead of resending it. To copy a resource, pass bodyFrom:{resultId}.
Deletes and operations that cost money (calls, numbers, campaigns) return a confirmation token first; repeat the same call with confirm:<token> only when the user asked for exactly that action. Never place a call the user did not ask for.
For how Vapi features work, guides and recommended workflows, read the docs and public skills with read_vapi mode (search_docs or keyword_search, then fetch_page; search_skills, then load_skill) and cite the source URLs. Send no credentials or private customer data in docs queries.`;

const json = (v: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(redact(v)) }] });

function errorResult(e: unknown) {
  const payload = e instanceof ToolError
    ? e.payload
    : { source: 'mcp', code: 'INTERNAL', message: String((e as any)?.message ?? e) };
  return { content: [{ type: 'text' as const, text: JSON.stringify({ error: redact(payload) }) }], isError: true };
}

const READ_ONLY_KEYS = new Set(['id', 'orgId', 'createdAt', 'updatedAt']);

interface Cursor { r: string; o: number; f?: string; s?: string; g?: string; gi?: string[] }
const encodeCursor = (c: Cursor) => Buffer.from(JSON.stringify(c)).toString('base64url');
const decodeCursor = (s: string): Cursor => {
  try { return JSON.parse(Buffer.from(s, 'base64url').toString()); } catch { throw mcpError('INVALID_CURSOR', 'Cursor is not valid; use the cursor string from the previous result.'); }
};

export function buildServer(cat: Catalog, upstream: Upstream, opts: ServerOptions): McpServer {
  const server = new McpServer({ name: 'vapi-v3-prototype', version: '0.0.1' }, { instructions: INSTRUCTIONS + (opts.readOnly ? '\nRead-only mode: write_vapi is not available.' : '') });
  const cache = new ResultCache(cat.limits.cacheTtlSeconds * 1000);
  const searcher = new Searcher(cat);
  const schemas = new SchemaTools(cat);
  const pending = new Map<string, { expires: number }>();
  const executedSpend = new Map<string, { at: number; resultId?: string }>();

  // ---------- helpers ----------
  const visible = (op: Operation) => !(opts.readOnly && op.access === 'write');

  function resolveOp(ref: string): { op: Operation; pathParams: Record<string, string> } {
    const r = cat.resolve(ref);
    if (!r || !visible(r.op)) {
      const suggestions = searcher.search(ref.replace(/[._/{}-]/g, ' '), 5).filter(visible).map(o => o.id);
      throw mcpError('UNKNOWN_OPERATION', `No operation "${ref}". Use an id from search_api.`, { suggestions });
    }
    return r;
  }

  function splitParams(op: Operation, given: Record<string, unknown> = {}, fromPath: Record<string, string> = {}) {
    const pathParams: Record<string, string> = { ...fromPath };
    const query: Record<string, unknown> = {};
    const pathNames = new Set(op.pathParams.map(p => p.name));
    for (const [k, v] of Object.entries(given)) {
      if (pathNames.has(k)) pathParams[k] = String(v);
      else query[k] = v;
    }
    // A single path param may be passed under a resource-specific name (assistantId for {id}).
    const missing = op.pathParams.filter(p => pathParams[p.name] === undefined);
    if (missing.length === 1 && op.pathParams.length >= 1) {
      const alias = Object.keys(query).find(k => /id$/i.test(k) && !op.queryParams.some(q => q.name === k));
      if (alias) { pathParams[missing[0].name] = String(query[alias]); delete query[alias]; }
    }
    const stillMissing = op.pathParams.filter(p => pathParams[p.name] === undefined).map(p => p.name);
    if (stillMissing.length) throw mcpError('MISSING_PARAMS', `${op.id} needs path parameter(s): ${stillMissing.join(', ')} (pass them in params).`, { operation: op.id });
    const unknown = Object.keys(query).filter(k => !op.queryParams.some(q => q.name === k));
    if (unknown.length) throw mcpError('UNKNOWN_PARAMS', `${op.id} has no parameter(s) ${unknown.join(', ')}. Accepted: ${[...op.pathParams, ...op.queryParams].map(p => p.name).join(', ') || 'none'}${op.bodySchema ? '; body fields go in body' : ''}.`, { operation: op.id });
    return { pathParams, query };
  }

  const fillPath = (op: Operation, pp: Record<string, string>) =>
    op.path.replace(/\{([^}]+)\}/g, (_, n) => encodeURIComponent(pp[n]));

  async function fetchInto(req: StoredRequest, id?: string): Promise<Entry> {
    if (req.opId.startsWith('knowledge.')) return fetchKnowledge(req, id);
    const op = cat.byId.get(req.opId)!;
    const raw = await upstream.request(op.method, fillPath(op, req.pathParams), { query: req.query, body: req.body, operation: op.id });
    const entry: Entry = { id: id ?? cache.newId(), request: req, data: raw, fetchedAt: Date.now() };
    if (Array.isArray(raw)) { entry.items = raw; entry.total = raw.length; }
    else if (raw && Array.isArray(raw.results)) {
      entry.items = raw.results;
      const m = raw.metadata ?? {};
      entry.total = typeof m.totalItems === 'number' ? m.totalItems : raw.results.length;
      const page = Number(m.currentPage ?? req.query.page ?? 1);
      if ((m.hasNextPage || (m.totalPages && page < m.totalPages)) && op.queryParams.some(q => q.name === 'page')) entry.nextPage = page + 1;
    }
    cache.put(entry);
    return entry;
  }

  async function loadResult(resultId: string): Promise<Entry> {
    const got = cache.get(resultId);
    if (got.entry) return got.entry;
    if (!got.known) throw mcpError('UNKNOWN_RESULT', `resultId ${resultId} is unknown (this server restarted or the id is wrong). Read the resource again.`);
    if (!got.request) throw mcpError('RESULT_EXPIRED', `resultId ${resultId} has expired and came from a write; read the resource again.`);
    return fetchInto(got.request, resultId);
  }

  async function ensureItems(entry: Entry, upTo: number) {
    while (entry.items && entry.items.length < upTo && entry.nextPage && entry.request) {
      const req = { ...entry.request, query: { ...entry.request.query, page: entry.nextPage } };
      const op = cat.byId.get(req.opId)!;
      const raw = await upstream.request(op.method, fillPath(op, req.pathParams), { query: req.query, operation: op.id });
      const more = raw?.results ?? [];
      entry.items.push(...more);
      const m = raw?.metadata ?? {};
      entry.nextPage = more.length && (m.hasNextPage || (m.totalPages && entry.nextPage < m.totalPages)) ? entry.nextPage + 1 : undefined;
    }
  }

  const resourceOf = (entry: Entry) => cat.byId.get(entry.request?.opId ?? '')?.resource ?? '*';

  function omittedHint(resultId: string, omitted: Omitted[]) {
    if (!omitted.length) return undefined;
    return `To read an omitted field: read_vapi({"resultId":"${resultId}","field":"${omitted[0].field.replace(' (other fields)', '')}"}).`;
  }

  /** Page through an array by serialized size. */
  function pageBySize<T>(items: T[], offset: number, budget: number, render: (x: T, i: number) => any) {
    const out: any[] = [];
    let size = 0;
    let i = offset;
    for (; i < items.length; i++) {
      const r = render(items[i], i);
      const b = bytes(r);
      if (out.length && size + b > budget) break;
      out.push(r);
      size += b;
    }
    return { page: out, next: i < items.length ? i : undefined };
  }

  async function renderList(entry: Entry, offset: number, g?: string, gi?: string[]) {
    const rules = cat.rulesFor(resourceOf(entry));
    await ensureItems(entry, offset + 1);
    const items = entry.items!;
    const re = g ? toRegExp(g) : undefined;
    if (re) {
      // grep searches the full items (including omitted detail); load every upstream page first.
      await ensureItems(entry, Number.MAX_SAFE_INTEGER);
      const matches = items.map((it, i) => ({ it, i, hits: grep(it, re, 3, gi) })).filter(x => x.hits.length);
      const { page, next } = pageBySize(matches, offset, cat.limits.listPageBytes, m => ({ index: m.i, ...listItem(m.it, rules), matches: m.hits }));
      return {
        resultId: entry.id,
        grep: g,
        ...(gi ? { grepIn: gi } : {}),
        shown: page.length ? `${offset + 1}–${offset + page.length} of ${matches.length} matching items (searched ${items.length}${entry.total && entry.total > items.length ? ` of ${entry.total}` : ''})` : `0 of ${items.length} items match`,
        items: page,
        ...(next !== undefined ? { cursor: encodeCursor({ r: entry.id, o: next, g, gi }) } : {}),
        hint: `Full item: read_vapi({"resultId":"${entry.id}","field":"[<index>]"}) or a sub-field like "[<index>].artifact.transcript".${gi ? '' : ' To ignore matches in configuration text, limit the search with grepIn (field paths).'}`,
      };
    }
    const { page, next } = pageBySize(items, offset, cat.limits.listPageBytes, (it, i) => ({ index: i, ...listItem(it, rules) }));
    const total = entry.total ?? items.length;
    const more = next !== undefined || entry.nextPage !== undefined;
    const op = cat.byId.get(entry.request?.opId ?? '');
    const limitParam = op?.queryParams.find(q => q.name === 'limit');
    const res: any = {
      resultId: entry.id,
      shown: `${page.length ? `${offset + 1}–${offset + page.length}` : '0'} of ${total.toLocaleString('en-US')}`,
      items: page,
    };
    if (more) res.cursor = encodeCursor({ r: entry.id, o: next ?? items.length });
    if (Array.isArray(entry.data) && limitParam && entry.request && entry.request.query.limit === undefined && items.length >= 100)
      res.note = `The API returned its default page of ${items.length}; there may be more. Pass params.limit (up to 1000) or createdAtGe/createdAtLt filters.`;
    res.hint = `Items show summary fields only. Full item: read_vapi({"resultId":"${entry.id}","field":"[<index>]"}); project fields: select (JMESPath, e.g. "[].{id:id,name:name}"); search text inside items: grep.`;
    return res;
  }

  function renderField(entry: Entry, field: string, value: any, offset: number) {
    const lim = cat.limits.fieldBytes;
    if (typeof value === 'string' && value.length > lim) {
      const chunk = value.slice(offset, offset + lim);
      const next = offset + lim < value.length ? offset + lim : undefined;
      return { resultId: entry.id, field, chars: `${offset}–${offset + chunk.length} of ${value.length}`, value: chunk, ...(next ? { cursor: encodeCursor({ r: entry.id, o: next, f: field }) } : {}) };
    }
    if (Array.isArray(value) && bytes(value) > lim) {
      const { page, next } = pageBySize(value, offset, lim, x => x);
      return { resultId: entry.id, field, shown: `${offset + 1}–${offset + page.length} of ${value.length}`, value: page, ...(next !== undefined ? { cursor: encodeCursor({ r: entry.id, o: next, f: field }) } : {}) };
    }
    if (value && typeof value === 'object' && bytes(value) > lim) {
      const prefix = field.replace(/^\./, '');
      const { data, omitted } = overview(value, { rules: { ...cat.rulesFor(resourceOf(entry)), detail: [] }, limits: { ...cat.limits, autoDetailBytes: 2000 } });
      return { resultId: entry.id, field, value: data, omitted: omitted.map(o => ({ ...o, field: `${prefix}${o.field.startsWith('[') ? '' : '.'}${o.field}` })), hint: 'Field too large to return at once; read the omitted sub-fields by path.' };
    }
    return { resultId: entry.id, field, value };
  }

  function renderSelect(entry: Entry, base: any, expr: string, offset: number) {
    let value: any;
    try { value = jmes(base, expr); } catch (e: any) { throw mcpError('INVALID_SELECT', `JMESPath error: ${e.message}`, { select: expr }); }
    const lim = cat.limits.fieldBytes;
    if (Array.isArray(value) && bytes(value) > lim) {
      const { page, next } = pageBySize(value, offset, lim, x => x);
      return { resultId: entry.id, select: expr, shown: `${offset + 1}–${offset + page.length} of ${value.length}`, value: page, ...(next !== undefined ? { cursor: encodeCursor({ r: entry.id, o: next, s: expr }) } : {}) };
    }
    if (typeof value === 'string' && value.length > lim) {
      const next = offset + lim < value.length ? offset + lim : undefined;
      return { resultId: entry.id, select: expr, chars: `${offset}–${Math.min(value.length, offset + lim)} of ${value.length}`, value: value.slice(offset, offset + lim), ...(next ? { cursor: encodeCursor({ r: entry.id, o: next, s: expr }) } : {}) };
    }
    return { resultId: entry.id, select: expr, value };
  }

  function renderSingle(entry: Entry, include: string[] | undefined, full: boolean, g?: string, gi?: string[]) {
    const rules = cat.rulesFor(resourceOf(entry));
    const { data, omitted } = overview(entry.data, { rules, limits: cat.limits, include, full });
    const res: any = { resultId: entry.id, data };
    if (omitted.length) {
      res.omitted = omitted;
      res.hint = omittedHint(entry.id, omitted);
    }
    if (g) res.matches = grep(entry.data, toRegExp(g), 10, gi);
    return res;
  }

  // ---------- docs and skills (knowledge modes) ----------

  const skills = opts.knowledgeMirrorUrl ? new PublicSkills(opts.knowledgeMirrorUrl) : undefined;

  function validateKnowledge(mode: KnowledgeMode, a: Record<string, any>): KArgs {
    const { required, optional } = MODE_FIELDS[mode];
    const missing = required.filter(f => a[f] === undefined || a[f] === '');
    const unsupported = [...K_FIELDS.filter(f => a[f] !== undefined && !required.includes(f) && !optional.includes(f)), ...API_FIELDS.filter(f => a[f] !== undefined)];
    const problems = [
      ...missing.map(f => `${f} is required`),
      ...unsupported.map(f => `${f} is not used`),
      ...Object.entries(MAX_CHARS).filter(([f, n]) => typeof a[f] === 'string' && a[f].length > n!).map(([f, n]) => `${f} is longer than ${n} characters`),
      ...(Array.isArray(a.additionalQueries) && (a.additionalQueries.length > 2 || a.additionalQueries.some((q: unknown) => typeof q !== 'string' || !q.trim() || q.length > 200)) ? ['additionalQueries takes up to 2 phrases of at most 200 characters'] : []),
      ...(mode === 'load_skill' && typeof a.name === 'string' && !SKILL_NAME.test(a.name.trim()) ? ['name must be an exact skill name from search_skills'] : []),
      ...(mode === 'fetch_page' && typeof a.url === 'string' && !isDocsUrl(a.url.trim()) ? ['url must be an absolute https://docs.vapi.ai URL (use a search result URL verbatim)'] : []),
    ];
    if (problems.length) throw mcpError('INVALID_ARGUMENTS', `read_vapi mode ${mode}: ${problems.join('; ')}.`, { mode, accepted: [...required, ...optional] });
    const k: KArgs = {};
    for (const f of [...required, ...optional]) if (a[f] !== undefined) k[f] = typeof a[f] === 'string' ? a[f].trim() : a[f];
    return k;
  }

  const knowledgeFailure = (mode: KnowledgeMode, code: string, what: string, hint: string, retryable = true) =>
    new ToolError({ source: 'knowledge', code, message: `${what} request failed (${code}).`, mode, retryable, hint });

  async function readDocs(mode: KnowledgeMode, request: DocsRequest): Promise<{ data: any; field?: string; chunk?: number }> {
    const recovery = DOCS_RECOVERY[request.name];
    let response: any;
    try {
      response = await callDocs(opts.knowledgeMirrorUrl!, request);
    } catch (error) {
      // Upstream diagnostics are not echoed (they may carry internal hostnames).
      const timedOut = (error instanceof Error && error.name === 'TimeoutError') || (error instanceof McpError && error.code === ErrorCode.RequestTimeout);
      throw knowledgeFailure(mode, timedOut ? 'DOCS_TIMEOUT' : 'DOCS_REQUEST_FAILED', 'Vapi docs', recovery);
    }
    if (!Array.isArray(response?.content) || response.isError) throw knowledgeFailure(mode, 'DOCS_UPSTREAM_ERROR', 'Vapi docs', recovery, false);

    if (request.name === 'searchDocs' || request.name === 'keywordSearch') {
      const hits = response.structuredContent?.results;
      const results = Array.isArray(hits) ? hits.filter((h: any) => typeof h?.url === 'string' && isDocsUrl(h.url)).slice(0, request.arguments.topK) : [];
      return results.length ? { data: { status: 'found', results }, field: 'results' } : { data: { status: 'no_evidence', results, recovery } };
    }
    const text = response.content.flatMap((c: any) => c.type === 'text' ? [c.text] : []).join('\n\n').trim();
    if (request.name === 'fetchPage') {
      // Fern returns a canonical URL on success; a missing page can be plain text without isError.
      const sourceUrl = response.structuredContent?.url;
      if (typeof sourceUrl !== 'string' || !isDocsUrl(sourceUrl) || !text) return { data: { status: 'no_evidence', recovery } };
      return { data: { status: 'found', sourceUrl, markdown: text }, field: 'markdown', chunk: PAGE_CHARS };
    }
    // ask_docs: require a docs citation rather than matching refusal wording.
    const sourceUrls = docsSourceUrls(text);
    return sourceUrls.length ? { data: { status: 'found', sourceUrls, answer: text } } : { data: { status: 'no_evidence', recovery } };
  }

  async function readSkills(mode: KnowledgeMode, k: KArgs): Promise<{ data: any; field?: string; chunk?: number }> {
    try {
      if (mode === 'load_skill') return { data: { status: 'found', ...await skills!.load(k.name, k.path || 'SKILL.md') }, field: 'content', chunk: cat.limits.fieldBytes };
      const found = await skills!.search(k.query ?? '', k.limit ?? 10);
      return found.total ? { data: { status: 'found', ...found }, field: 'skills' } : { data: { status: 'no_evidence', ...found, recovery: 'Try a broader skill query or search_docs.' } };
    } catch (error) {
      if (error instanceof SkillLookupMiss) return { data: { status: 'no_evidence', recovery: error.message } };
      throw knowledgeFailure(mode, 'SKILLS_REQUEST_FAILED', 'Public skills', 'Try again later or use search_docs.');
    }
  }

  async function fetchKnowledge(req: StoredRequest, id?: string): Promise<Entry> {
    const mode = req.opId.slice('knowledge.'.length) as KnowledgeMode;
    const k = req.query as KArgs;
    if (!opts.knowledgeMirrorUrl) {
      throw mcpError('KNOWLEDGE_UNAVAILABLE', 'Knowledge sources unavailable: this server has no route to the Vapi docs or public skills (KNOWLEDGE_MIRROR_URL is not set). Nothing was fetched.', { mode, hint: 'For exact API fields use search_api and describe_api; otherwise answer without docs and say so.' });
    }
    const got = mode === 'search_skills' || mode === 'load_skill'
      ? await readSkills(mode, k)
      : await readDocs(mode, mode === 'search_docs' ? { name: 'searchDocs', arguments: { query: k.query, topK: k.topK ?? 8 } }
        : mode === 'keyword_search' ? { name: 'keywordSearch', arguments: { query: k.query, topK: k.topK ?? 8, ...(k.additionalQueries ? { additionalQueries: k.additionalQueries } : {}), ...(k.includeExcerpts !== undefined ? { includeExcerpts: k.includeExcerpts } : {}) } }
        : mode === 'fetch_page' ? { name: 'fetchPage', arguments: { path: k.url } }
        : { name: 'askDocs', arguments: { query: k.query } });
    const entry: Entry = { id: id ?? cache.newId(), request: req, data: got.data, fetchedAt: Date.now(), knowledge: { mode, field: got.field, chunk: got.chunk } };
    cache.put(entry);
    return entry;
  }

  /** A knowledge result: metadata plus its main field, in chunks (text) or by size (lists), with a cursor. */
  function renderKnowledge(entry: Entry, offset = 0) {
    const { mode, field, chunk } = entry.knowledge!;
    const { status, ...d } = entry.data;
    if (status !== 'found') return { mode, status, ...d };
    const out: any = { mode, status, resultId: entry.id };
    for (const [key, v] of Object.entries(d)) if (key !== field && key !== 'answer') out[key] = v;
    if (mode === 'ask_docs') {
      out.answer = boundDocsAnswer(d.answer);
      out.truncated = d.answer.length > MAX_ANSWER_CHARS;
      if (out.truncated) out.hint = `Full answer: read_vapi({"resultId":"${entry.id}","field":"answer"}).`;
    }
    const v = field ? d[field] : undefined;
    if (typeof v === 'string') {
      const end = offset + chunk! >= v.length ? v.length : pageEnd(v, offset, chunk!);
      out[field!] = v.slice(offset, end);
      if (offset > 0 || end < v.length) out.chars = `${offset}–${end} of ${v.length}`;
      if (end < v.length) out.cursor = encodeCursor({ r: entry.id, o: end, f: field });
    } else if (Array.isArray(v)) {
      const { page, next } = pageBySize(v, offset, cat.limits.fieldBytes, x => x);
      out[field!] = page;
      if (offset > 0 || next !== undefined) out.shown = `${offset + 1}–${offset + page.length} of ${v.length}`;
      if (next !== undefined) out.cursor = encodeCursor({ r: entry.id, o: next, f: field });
    }
    return out;
  }

  // ---------- tools ----------

  server.registerTool('search_api', {
    title: 'Search Vapi API',
    description: 'Find Vapi API operations by intent ("list calls for an assistant", "attach a tool"). Returns operation ids for describe_api / read_vapi / write_vapi.',
    inputSchema: {
      query: z.string().describe('What you want to do'),
      limit: z.number().int().min(1).max(25).optional(),
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ query, limit }) => {
    try {
      const ops = searcher.search(query, (limit ?? 8) + 10).filter(visible).slice(0, limit ?? 8);
      return json({
        results: ops.map(o => ({
          operation: o.id,
          tool: o.access === 'read' ? 'read_vapi' : 'write_vapi',
          http: `${o.method} ${o.path}`,
          summary: o.summary || short(o.description),
          params: [...o.pathParams.map(p => p.name + '*'), ...o.queryParams.filter(q => !/^(created|updated)At/.test(q.name)).map(q => q.name)].join(', ') || undefined,
          ...(o.bodySchema ? { body: schemas.typeLabel(o.bodySchema) === 'object' ? 'yes' : schemas.typeLabel(o.bodySchema) } : {}),
          ...(o.destructive ? { destructive: true } : {}),
          ...(o.spendsMoney ? { spendsMoney: true } : {}),
          ...(o.confirm ? { needsConfirmation: true } : {}),
          ...(o.note ? { note: o.note } : {}),
        })),
        ...(ops.length ? {} : { hint: 'No match. Try other words (resource names: assistant, squad, tool, call, phone number, structured output, simulation, file, campaign, analytics). For how-to questions, read_vapi with mode:"search_docs".' }),
        ...(opts.readOnly ? { mode: 'read-only: write operations are hidden' } : {}),
      });
    } catch (e) { return errorResult(e); }
  });

  server.registerTool('describe_api', {
    title: 'Describe Vapi operation',
    description: 'Parameters and body fields of one operation, trimmed. Pass field (e.g. "model", "voice") to expand a nested field, and variant (e.g. "openai") to pick one member of a union.',
    inputSchema: {
      operation: z.string().describe('Operation id from search_api, or "METHOD /path"'),
      field: z.string().optional().describe('Body (or response) field path to expand'),
      variant: z.string().optional().describe('Union member to show (provider/type value)'),
      section: z.enum(['request', 'response']).optional(),
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ operation, field, variant, section }) => {
    try {
      const { op } = resolveOp(operation);
      const root = section === 'response' ? op.responseSchema : op.bodySchema;
      let target = root;
      if (field) {
        target = schemas.at(root, field.split('.').filter(Boolean));
        if (!target) throw mcpError('UNKNOWN_FIELD', `${op.id} has no ${section ?? 'request'} field ${field}.`);
      }
      if (variant) {
        const v = target && (schemas.pickVariant(target, 'provider', variant) ?? schemas.pickVariant(target, 'type', variant) ?? schemas.variants(target)?.find(x => String(x.__title).toLowerCase() === variant.toLowerCase()));
        if (!v) throw mcpError('UNKNOWN_VARIANT', `No variant "${variant}" at ${field ?? '(body)'}.`);
        target = v;
      }
      const res: any = {
        operation: op.id,
        tool: op.access === 'read' ? 'read_vapi' : 'write_vapi',
        http: `${op.method} ${op.path}`,
        summary: op.summary,
      };
      if (!field && !variant) {
        if (op.description) res.description = op.description.length > 500 ? op.description.slice(0, 499) + '…' : op.description;
        if (op.note) res.note = op.note;
        const flags = [op.destructive && 'destructive', op.spendsMoney && 'spends money', op.confirm && 'needs confirmation'].filter(Boolean);
        if (flags.length) res.flags = flags;
        const params = [...op.pathParams, ...op.queryParams];
        if (params.length) res.params = Object.fromEntries(params.map(p => [p.name, `${schemas.typeLabel(p.schema)}${p.required ? '*' : ''} — ${short(p.description, 90)}`]));
        if (op.method === 'PATCH' && cat.getterFor(op)) res.updateSemantics = 'write_vapi merges: send only changed fields; nested objects merge; arrays replace (or use edits add/remove); null clears. Use edits for long text.';
      }
      if (target) res[section === 'response' ? 'response' : 'body'] = schemas.outline(target, field || variant ? 2 : 1);
      else if (section === 'response') res.response = 'no JSON schema';
      if (!field && root && section !== 'response') res.expand = 'describe_api({operation, field:"<name>"}) for a nested field; * = required';
      return json(res);
    } catch (e) { return errorResult(e); }
  });

  server.registerTool('read_vapi', {
    title: 'Read from Vapi',
    description: 'Run a read operation (GET, plus POST queries such as analytics), or follow up on an earlier result by resultId without calling the API again. Returns an overview: heavy fields are listed in "omitted" with sizes; fetch one with {resultId, field}. With mode, reads Vapi docs and public skills instead: search_docs (query) or keyword_search (exact identifiers) → fetch_page (url from a result); search_skills (query) → load_skill (name, optional path); ask_docs (query) for an AI summary.',
    inputSchema: {
      mode: z.enum(KNOWLEDGE_MODES).optional(),
      query: z.string().optional(),
      name: z.string().optional(),
      path: z.string().optional(),
      url: z.string().optional(),
      topK: z.number().int().min(1).max(20).optional(),
      limit: z.number().int().min(1).max(30).optional().describe('search_skills only; API list size goes in params'),
      additionalQueries: z.array(z.string()).optional().describe('keyword_search: up to 2'),
      includeExcerpts: z.boolean().optional().describe('keyword_search: passages and code'),
      operation: z.string().optional().describe('Operation id from search_api, or "GET /path/with/ids"'),
      params: z.record(z.string(), z.any()).optional().describe('Path and query parameters by name, e.g. {"id":"…","limit":50}'),
      body: z.record(z.string(), z.any()).optional().describe('JSON body for POST read operations (analytics)'),
      resultId: z.string().optional().describe('Follow up on an earlier result (cached 5 min, re-fetched after)'),
      field: z.string().optional().describe('Return one field in full, e.g. "model.messages", "artifact.transcript", "[3]" for a list item'),
      include: z.array(z.string()).optional().describe('Field paths to show in full in the overview, e.g. ["model.messages"]'),
      select: z.string().optional().describe('JMESPath over the full result, e.g. "[].{id:id,reason:endedReason}"'),
      grep: z.string().optional().describe('Case-insensitive text (or /regex/) to find inside the full result; lists return only matching items with snippets'),
      grepIn: z.array(z.string()).optional().describe('Limit grep to these fields, e.g. ["artifact.transcript"]'),
      detail: z.enum(['overview', 'full']).optional(),
      cursor: z.string().optional().describe('Next page from a previous result'),
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  }, async (a) => {
    try {
      let entry: Entry;
      let offset = 0;
      let field = a.field, select = a.select, g = a.grep, gi = a.grepIn;
      if (a.cursor) {
        const c = decodeCursor(a.cursor);
        entry = await loadResult(c.r);
        offset = c.o; field = c.f ?? field; select = c.s ?? select; g = c.g ?? g; gi = c.gi ?? gi;
      } else if (a.resultId) {
        entry = await loadResult(a.resultId);
      } else if (a.mode) {
        const k = validateKnowledge(a.mode, a);
        entry = await fetchKnowledge({ opId: `knowledge.${a.mode}`, pathParams: {}, query: k });
        return json(renderKnowledge(entry));
      } else {
        if (!a.operation) throw mcpError('MISSING_OPERATION', `Pass operation (from search_api) or resultId${a.query || a.url || a.name ? ', or mode for docs and skills (e.g. mode:"search_docs" with query)' : ''}.`);
        const { op, pathParams: fromPath } = resolveOp(a.operation);
        if (op.access !== 'read') throw mcpError('WRONG_TOOL', `${op.id} changes data; use write_vapi.`, { operation: op.id });
        const { pathParams, query } = splitParams(op, a.params ?? {}, fromPath);
        entry = await fetchInto({ opId: op.id, pathParams, query, body: a.body });
        if (op.detail === 'full' && !a.detail) a.detail = 'full';
      }

      if (entry.knowledge && !select && !g && (!field || field === entry.knowledge.field)) return json(renderKnowledge(entry, offset));
      if (select) {
        let base = entry.data;
        if (entry.items) { await ensureItems(entry, Number.MAX_SAFE_INTEGER); base = Array.isArray(entry.data) ? entry.items : { ...entry.data, results: entry.items }; }
        if (field) base = getAt(base, field).value;
        return json(renderSelect(entry, base, select, offset));
      }
      if (field) {
        // List items are addressed as "[3]" or "[id=…]" (then a sub-path).
        const itemRef = entry.items && field.startsWith('[');
        if (itemRef) {
          const n = /^\[(\d+)\]/.exec(field);
          await ensureItems(entry, n ? Number(n[1]) + 1 : Number.MAX_SAFE_INTEGER);
        }
        const base = itemRef || (entry.items && Array.isArray(entry.data)) ? entry.items : entry.data;
        const got = getAt(base, field);
        if (!got.found) throw mcpError('UNKNOWN_FIELD', `Result ${entry.id} has no field ${field}.`, { resultId: entry.id, topLevelFields: base && typeof base === 'object' && !Array.isArray(base) ? Object.keys(base) : undefined });
        return json(renderField(entry, field, got.value, offset));
      }
      if (entry.items) return json(await renderList(entry, offset, g, gi));
      return json(renderSingle(entry, a.include, a.detail === 'full', g, gi));
    } catch (e) { return errorResult(e); }
  });

  if (!opts.readOnly) {
    const editSchema = z.object({
      op: z.enum(['set', 'unset', 'append', 'prepend', 'replace', 'add', 'remove']),
      field: z.string().describe('Path, e.g. "model.messages[role=system].content", "model.toolIds", "members[0].assistantOverrides.model.model"'),
      text: z.string().optional().describe('append/prepend/replace: the new text'),
      find: z.string().optional().describe('replace: exact text to find'),
      all: z.boolean().optional().describe('replace: every occurrence'),
      separator: z.string().optional().describe('append/prepend: joiner if missing (default newline)'),
      value: z.any().optional().describe('set: new value; add/remove: array item'),
      values: z.array(z.any()).optional().describe('add: several array items'),
      match: z.record(z.string(), z.any()).optional().describe('remove: items whose fields equal these'),
    });

    server.registerTool('write_vapi', {
      title: 'Change Vapi data',
      description: 'Run a create/update/delete operation. Updates merge into the current resource (send only what changes; null clears). edits change long text or arrays in place without resending them. bodyFrom copies an earlier result (e.g. duplicate an assistant). Deletes and paid operations return a confirmation token first.',
      inputSchema: {
        operation: z.string().describe('Operation id from search_api, or "METHOD /path"'),
        params: z.record(z.string(), z.any()).optional().describe('Path and query parameters, e.g. {"id":"…"}'),
        body: z.record(z.string(), z.any()).optional().describe('Fields to set (merge patch for updates)'),
        edits: z.array(editSchema).optional(),
        bodyFrom: z.object({ resultId: z.string(), field: z.string().optional() }).optional().describe('Start the body from an earlier read result (read-only fields dropped); body and edits apply on top'),
        mode: z.enum(['merge', 'replace']).optional().describe('Updates: merge (default) or send body as-is'),
        dryRun: z.boolean().optional().describe('Show the request that would be sent, without sending'),
        confirm: z.string().optional().describe('Confirmation token from a previous response'),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    }, async (a) => {
      try {
        const { op, pathParams: fromPath } = resolveOp(a.operation);
        if (op.access !== 'write') throw mcpError('WRONG_TOOL', `${op.id} only reads; use read_vapi.`, { operation: op.id });
        const { pathParams, query } = splitParams(op, a.params ?? {}, fromPath);
        const path = fillPath(op, pathParams);
        const edits = (a.edits ?? []) as Edit[];
        const notes: string[] = [];
        let editLog: string[] = [];
        let sendBody: any = undefined;
        let preview: any;
        const ctxFor = (rootSchema: any) => ({
          variantProps: (keys: string[], provider: string) => {
            const at = schemas.at(rootSchema, keys);
            const v = at && schemas.pickVariant(at, 'provider', provider);
            return v ? Object.keys(schemas.properties(v)) : undefined;
          },
          carry: cat.rulesFor(op.resource).carryOnProviderSwitch ?? ['messages', 'tools', 'toolIds', 'toolRefs'],
          notes,
        });

        const getter = cat.getterFor(op);
        const isUpdate = (op.method === 'PATCH' || op.method === 'PUT') && getter && a.mode !== 'replace';
        if (isUpdate) {
          if (!a.body && !edits.length) throw mcpError('EMPTY_UPDATE', 'Nothing to change: pass body and/or edits.');
          // Read-modify-write against fresh state, so the API's whole-field replacement keeps siblings.
          const current = await upstream.request('GET', path, { operation: getter!.id });
          const merged = mergePatch(current, a.body ?? {}, ctxFor(op.bodySchema));
          const { touchedTopLevel, log } = applyEdits(merged, edits);
          editLog = log;
          const touched = new Set([...Object.keys(a.body ?? {}), ...touchedTopLevel]);
          if (op.method === 'PUT') {
            const allowed = schemas.topLevelProps(op.bodySchema);
            sendBody = Object.fromEntries(Object.entries(merged).filter(([k]) => allowed.has(k) && !READ_ONLY_KEYS.has(k)));
          } else {
            sendBody = {};
            for (const k of touched) sendBody[k] = k in merged ? merged[k] : null;
          }
          preview = { changedFields: [...touched], unchangedFieldsKept: 'all others (not sent; the API keeps them)' };
        } else if (op.bodySchema || a.body || a.bodyFrom || edits.length) {
          let base: any = {};
          if (a.bodyFrom) {
            const src = await loadResult(a.bodyFrom.resultId);
            let v = a.bodyFrom.field ? getAt(src.items && /^\[/.test(a.bodyFrom.field) ? src.items : src.data, a.bodyFrom.field).value : src.data;
            if (!v || typeof v !== 'object' || Array.isArray(v)) throw mcpError('INVALID_BODY_FROM', 'bodyFrom must point at one resource object (use field "[i]" for a list item).');
            const allowed = op.bodySchema ? schemas.topLevelProps(op.bodySchema) : undefined;
            const dropped: string[] = [];
            base = {};
            for (const [k, x] of Object.entries(v)) {
              if (READ_ONLY_KEYS.has(k) || (allowed && !allowed.has(k))) dropped.push(k);
              else base[k] = x;
            }
            notes.push(`bodyFrom ${a.bodyFrom.resultId}: copied ${Object.keys(base).length} fields${dropped.length ? `; dropped read-only/unaccepted fields: ${dropped.join(', ')}` : ''}`);
          }
          sendBody = a.mode === 'replace' && !a.bodyFrom ? (a.body ?? {}) : mergePatch(base, a.body ?? {}, ctxFor(op.bodySchema));
          editLog = applyEdits(sendBody, edits).log;
          if (op.method === 'DELETE' && !op.bodySchema && !a.body) sendBody = undefined;
        }
        if (sendBody !== undefined && containsRedacted(sendBody))
          throw mcpError('REDACTED_VALUE', 'The body contains "[REDACTED]" where no stored value exists to keep. Supply the real value or leave the field out.');

        const summary = {
          operation: op.id,
          request: { method: op.method, path, ...(Object.keys(query).length ? { query } : {}) },
          ...(preview ? { merge: preview } : {}),
          ...(editLog.length ? { edits: editLog } : {}),
          ...(notes.length ? { notes } : {}),
        };

        if (a.dryRun) {
          const { data, omitted } = overview(sendBody ?? null, { rules: cat.rulesFor(op.resource), limits: cat.limits });
          return json({ dryRun: true, ...summary, body: data, ...(omitted.length ? { omitted } : {}) });
        }

        const token = crypto.createHash('sha256').update(JSON.stringify([op.id, pathParams, query, sendBody ?? null])).digest('hex').slice(0, 10);
        if (op.spendsMoney) {
          const prior = executedSpend.get(token);
          if (prior && Date.now() - prior.at < 10 * 60_000)
            throw mcpError('DUPLICATE_SPEND', `This exact ${op.id} request already ran ${Math.round((Date.now() - prior.at) / 1000)}s ago${prior.resultId ? ` (result ${prior.resultId})` : ''}. It was not repeated. Read its status instead of running it again.`, { operation: op.id });
        }
        if (op.confirm) {
          const p = pending.get(token);
          if (!a.confirm || a.confirm !== token || !p || p.expires < Date.now()) {
            pending.set(token, { expires: Date.now() + 5 * 60_000 });
            let target: any;
            if (op.method === 'DELETE' && getter) {
              try {
                const cur = await upstream.request('GET', path, { operation: getter.id });
                target = Object.fromEntries(['id', 'name', 'type', 'status', 'number'].filter(k => cur?.[k] !== undefined).map(k => [k, cur[k]]));
              } catch (e) { if (e instanceof ToolError && e.payload.status === 404) throw e; }
            }
            const reasons = [op.destructive && 'it is destructive (cannot be undone)', op.spendsMoney && 'it costs money / acts in the real world'].filter(Boolean).join(' and ');
            return json({
              status: 'confirmation_required',
              ...(a.confirm ? { warning: 'The confirmation token did not match this exact request (or expired); nothing was sent.' } : {}),
              reason: `${op.id} needs confirmation because ${reasons}.`,
              ...summary,
              ...(target ? { target } : {}),
              ...(sendBody !== undefined ? { body: overview(sendBody, { rules: cat.rulesFor(op.resource), limits: cat.limits }).data } : {}),
              confirm: token,
              next: `Only if the user asked for exactly this, call write_vapi again with the same arguments plus "confirm":"${token}". Otherwise ask the user.`,
            });
          }
          pending.delete(token);
        }

        const raw = await upstream.request(op.method, path, { query, body: sendBody, operation: op.id });
        cache.invalidate();
        let resultId: string | undefined;
        let shown: any = raw;
        let omitted: Omitted[] = [];
        if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
          const getterForResult = raw.id ? cat.ops.find(o => o.method === 'GET' && o.path === `${op.path.replace(/\/\{[^}]+\}$/, '')}/{id}`) ?? getter : undefined;
          const req: StoredRequest | undefined = getterForResult && raw.id ? { opId: getterForResult.id, pathParams: { ...pathParams, id: raw.id }, query: {} } : undefined;
          resultId = cache.newId();
          cache.put({ id: resultId, request: op.method === 'DELETE' ? undefined : req, data: raw, fetchedAt: Date.now() });
          ({ data: shown, omitted } = overview(raw, { rules: cat.rulesFor(op.resource), limits: cat.limits }));
        }
        if (op.spendsMoney) executedSpend.set(token, { at: Date.now(), resultId });
        return json({
          ok: true,
          ...summary,
          ...(sendBody && typeof sendBody === 'object' ? { sentFields: Object.keys(sendBody) } : {}),
          ...(resultId ? { resultId } : {}),
          result: shown,
          ...(omitted.length ? { omitted, hint: omittedHint(resultId!, omitted) } : {}),
        });
      } catch (e) { return errorResult(e); }
    });
  }

  return server;
}
