/**
 * Offline knowledge mirror. Serves the recorded snapshot (knowledge-snapshot/, written by
 * record.ts) under original-host paths, so a candidate rewrites `https://<host>/<path>` to
 * `${KNOWLEDGE_MIRROR_URL}/<host>/<path>`:
 *
 *   GET  /docs.vapi.ai/<path>                        recorded llms.txt indexes and `.md` pages
 *   GET  /api.github.com/repos/VapiAI/skills/...      pinned commit (also as commits/main) and tree
 *   GET  /raw.githubusercontent.com/VapiAI/skills/<sha or main>/<path>
 *   POST /docs.vapi.ai/_mcp/server                    MCP Streamable HTTP (stateless, JSON responses)
 *
 * The MCP endpoint is a real MCP server (SDK `Server`), so JSON-RPC ids, protocol negotiation,
 * notifications and any Mcp-Session-Id header are handled by the SDK, not by matching bodies.
 * `tools/list` returns the recorded list. `tools/call` replays by tool name plus normalised arguments:
 *
 *   searchDocs / keywordSearch  recorded result for the same normalised query (sliced to topK;
 *                               keywordSearch excerpts dropped unless includeExcerpts), otherwise a
 *                               BM25 search over the recorded pages in the same result shape
 *   askDocs                     recorded answer for the same normalised question, otherwise the top
 *                               passages of that search with `[^n]: url` citations
 *   fetchPage                   recorded result, otherwise the recorded `.md` page (fetchPage returns
 *                               the `.md` text verbatim; record.ts checks this), otherwise the
 *                               upstream's "Fetch failed: No page found at …" text
 *
 * Anything not in the snapshot gets a 404 (GET) and every request is logged with how it was served.
 * The mirror never makes a network request.
 */
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http';
import path from 'node:path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { loadSnapshot, normalizeQuery, SNAPSHOT_DIR, type SnapshotManifest } from './snapshot.js';

const DOCS_HOST = 'docs.vapi.ai';
const DOCS_MCP_PATH = `/${DOCS_HOST}/_mcp/server`;

export interface MirrorLogEntry {
  seq: number;
  method: string;
  /** `host/path?query`, as the candidate asked for it. */
  url: string;
  status: number;
  /** How it was served: hit, alias, miss, mcp:<method>, or <tool>:<recorded|normalized|fallback|page|miss>. */
  served: string;
  detail?: string;
}

export interface RunningMirror {
  url: string;
  log: MirrorLogEntry[];
  close(): Promise<void>;
}

// ---------------------------------------------------------------- fallback search over recorded pages

interface Passage {
  title: string;
  url: string;
  anchor: string | null;
  text: string;
  tokens: string[];
}

const STOP = new Set('a an and are as at be by can do does for from how i in is it its my of on or the this to what when which with you your vapi'.split(' '));
const tokenize = (s: string) => (s.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}._-]*/gu) ?? []).map((t) => t.replace(/[._-]+$/, '')).filter((t) => t && !STOP.has(t));
const slug = (s: string) => s.toLowerCase().replace(/[`*_]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function plain(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/```\w*/g, ' '))
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*`|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

class PassageIndex {
  readonly passages: Passage[] = [];
  private df = new Map<string, number>();
  private avgLen = 1;

  constructor(pages: Array<{ url: string; markdown: string }>) {
    for (const { url, markdown } of pages) {
      // Drop the site-wide preamble (a block of "> " lines before the page title).
      const body = markdown.replace(/^(>[^\n]*\n)+\n?/, '');
      const title = /^# (.+)$/m.exec(body)?.[1]?.trim() ?? url;
      const sections = body.split(/\n(?=#{1,3} )/);
      for (const section of sections) {
        const heading = /^#{1,3} (.+)$/m.exec(section)?.[1]?.trim();
        const text = plain(section);
        if (text.length < 40) continue;
        const tokens = [...tokenize(text), ...tokenize(title), ...tokenize(title), ...tokenize(heading ?? '')];
        this.passages.push({ title, url, anchor: heading && heading !== title ? slug(heading) : null, text, tokens });
      }
    }
    for (const p of this.passages) for (const t of new Set(p.tokens)) this.df.set(t, (this.df.get(t) ?? 0) + 1);
    this.avgLen = this.passages.reduce((a, p) => a + p.tokens.length, 0) / Math.max(1, this.passages.length);
  }

  search(query: string, topK: number): Array<Passage & { score: number }> {
    const terms = [...new Set(tokenize(query))];
    const N = this.passages.length;
    const scored = this.passages.map((p) => {
      let score = 0;
      for (const t of terms) {
        const tf = p.tokens.filter((x) => x === t).length;
        if (!tf) continue;
        const idf = Math.log(1 + (N - (this.df.get(t) ?? 0) + 0.5) / ((this.df.get(t) ?? 0) + 0.5));
        score += (idf * tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * (p.tokens.length / this.avgLen)));
      }
      return { ...p, score };
    });
    return scored.filter((p) => p.score > 0).sort((a, b) => b.score - a.score || a.url.localeCompare(b.url)).slice(0, topK);
  }
}

const snippet = (text: string, n = 600) => (text.length > n ? `${text.slice(0, n)}...` : text);

// ---------------------------------------------------------------- snapshot access

class Snapshot {
  readonly manifest: SnapshotManifest;
  private index?: PassageIndex;

  constructor(readonly dir: string) {
    const m = loadSnapshot(dir);
    if (!m) throw new Error(`no knowledge snapshot at ${dir} (run \`npm run record-knowledge\`)`);
    this.manifest = m;
  }

  /** Resolve `GET host/path?query` through exact keys, aliases and prefix aliases. */
  resolve(key: string): { key: string; via: 'hit' | 'alias' } | null {
    if (this.manifest.http[key]) return { key, via: 'hit' };
    const alias = this.manifest.aliases[key];
    if (alias && this.manifest.http[alias]) return { key: alias, via: 'alias' };
    for (const [from, to] of Object.entries(this.manifest.prefixAliases)) {
      if (key.startsWith(from) && this.manifest.http[to + key.slice(from.length)]) return { key: to + key.slice(from.length), via: 'alias' };
    }
    return null;
  }

  body(key: string): Buffer {
    return readFileSync(path.join(this.dir, this.manifest.http[key]!.file));
  }

  get docsMcp() {
    return this.manifest.mcp[`${DOCS_HOST}/_mcp/server`];
  }

  recorded(tool: string, normalized: string): any | null {
    const call = this.docsMcp?.calls.find((c) => c.tool === tool && c.normalizedQuery === normalized);
    return call ? JSON.parse(readFileSync(path.join(this.dir, call.file), 'utf8')) : null;
  }

  /** Recorded `.md` page for a docs URL, or null. */
  page(url: string): string | null {
    const key = `GET ${DOCS_HOST}${new URL(url).pathname}.md`;
    return this.manifest.http[key] ? this.body(key).toString('utf8') : null;
  }

  passages(): PassageIndex {
    if (!this.index) {
      const pages = Object.entries(this.manifest.http)
        .filter(([k]) => k.startsWith(`GET ${DOCS_HOST}/`) && k.endsWith('.md'))
        .map(([k]) => ({ url: `https://${DOCS_HOST}${k.slice(`GET ${DOCS_HOST}`.length, -3)}`, markdown: this.body(k).toString('utf8') }));
      this.index = new PassageIndex(pages);
    }
    return this.index;
  }
}

/** `https://docs.vapi.ai/x/y#a`, `/x/y.md`, `x/y/` → `https://docs.vapi.ai/x/y`. */
export function docsPageUrl(p: string): string {
  let s = String(p).trim();
  if (!/^https?:\/\//.test(s)) s = `https://${DOCS_HOST}/${s.replace(/^\/+/, '')}`;
  const u = new URL(s);
  const pathname = u.pathname.replace(/\.md$/, '').replace(/\/+$/, '') || '/';
  return `https://${u.host}${pathname}`;
}

// ---------------------------------------------------------------- docs MCP tools

type ToolResult = { content: Array<{ type: 'text'; text: string }>; structuredContent?: Record<string, unknown>; isError?: boolean };
const jsonResult = (structured: Record<string, unknown>): ToolResult => ({ content: [{ type: 'text', text: JSON.stringify(structured, null, 2) }], structuredContent: structured });

function callDocsTool(snap: Snapshot, name: string, args: Record<string, any>): { result: ToolResult; served: string; detail?: string } {
  const topK = Math.min(20, Math.max(1, Number.isInteger(args.topK) ? args.topK : 8));
  if (name === 'searchDocs' || name === 'keywordSearch') {
    const extra: string[] = Array.isArray(args.additionalQueries) ? args.additionalQueries.map(String) : [];
    const query = String(args.query ?? '');
    const recorded = extra.length ? null : snap.recorded(name, normalizeQuery(query));
    let results: any[];
    let served: string;
    if (recorded?.structuredContent?.results) {
      results = recorded.structuredContent.results.slice(0, topK).map((r: any, i: number) => ({ ...r, rank: i + 1 }));
      served = 'recorded';
    } else {
      const hits = snap.passages().search([query, ...extra].join(' '), topK);
      results = hits.map((h, i) =>
        name === 'searchDocs'
          ? { rank: i + 1, title: h.title, url: h.url, anchor: h.anchor, kind: 'page', snippet: snippet(h.text), score: Number(h.score.toFixed(4)) }
          : { rank: i + 1, title: h.title, url: h.anchor ? `${h.url}#${h.anchor}` : h.url, kind: 'markdown', snippet: snippet(h.text, 300), score: Number(h.score.toFixed(4)), ...(i < 3 ? { excerpt: snippet(h.text, 1500) } : {}) },
      );
      served = 'fallback';
    }
    if (name === 'keywordSearch' && !args.includeExcerpts) results = results.map(({ excerpt: _e, ...r }) => r);
    return { result: jsonResult({ results }), served, detail: query };
  }
  if (name === 'askDocs') {
    const query = String(args.query ?? '');
    const recorded = snap.recorded('askDocs', normalizeQuery(query));
    if (recorded) return { result: recorded, served: 'recorded', detail: query };
    const hits = snap.passages().search(query, 3);
    const urls = [...new Set(hits.map((h) => h.url))];
    const text = hits.length
      ? `${hits.map((h) => `${snippet(h.text, 900)} [^${urls.indexOf(h.url) + 1}]`).join('\n\n')}\n\n${urls.map((u, i) => `[^${i + 1}]: ${u}`).join('\n')}`
      : 'I could not find anything about that in the documentation.';
    return { result: { content: [{ type: 'text', text }] }, served: 'fallback', detail: query };
  }
  if (name === 'fetchPage') {
    let url: string;
    try {
      url = docsPageUrl(String(args.path ?? ''));
    } catch {
      return { result: { content: [{ type: 'text', text: `Fetch failed: No page found at ${args.path}` }] }, served: 'miss', detail: String(args.path) };
    }
    const recorded = snap.recorded('fetchPage', url);
    if (recorded) return { result: recorded, served: 'recorded', detail: url };
    const md = new URL(url).host === DOCS_HOST ? snap.page(url) : null;
    if (md !== null) return { result: { content: [{ type: 'text', text: md }], structuredContent: { url } }, served: 'page', detail: url };
    return { result: { content: [{ type: 'text', text: `Fetch failed: No page found at ${url}` }] }, served: 'miss', detail: url };
  }
  return { result: { content: [{ type: 'text', text: `Unknown tool: ${name}` }], isError: true }, served: 'miss', detail: name };
}

function docsMcpServer(snap: Snapshot, onCall: (served: string, detail?: string) => void): Server {
  const rec = snap.docsMcp;
  const info = rec?.initialize?.serverInfo ?? { name: 'fern-docs-mcp-server', version: '1.0.0' };
  const server = new Server(info, { capabilities: rec?.initialize?.capabilities ?? { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    onCall('mcp:tools/list');
    return rec?.toolsList ?? { tools: [] };
  });
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { result, served, detail } = callDocsTool(snap, request.params.name, (request.params.arguments ?? {}) as Record<string, any>);
    onCall(`${request.params.name}:${served}`, detail);
    return result as any;
  });
  return server;
}

// ---------------------------------------------------------------- HTTP server

async function readBody(req: IncomingMessage): Promise<unknown> {
  let text = '';
  for await (const chunk of req) text += chunk;
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export async function startKnowledgeMirror(options: { snapshotDir?: string } = {}): Promise<RunningMirror> {
  const snap = new Snapshot(options.snapshotDir ?? SNAPSHOT_DIR);
  const log: MirrorLogEntry[] = [];
  let seq = 0;

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const u = new URL(req.url ?? '/', 'http://mirror');
    const url = `${u.pathname.slice(1)}${u.search}`;
    const entry: MirrorLogEntry = { seq: ++seq, method: req.method ?? 'GET', url, status: 0, served: 'miss' };
    log.push(entry);
    const send = (status: number, contentType: string, body: string | Buffer) => {
      entry.status = status;
      res.writeHead(status, { 'content-type': contentType });
      res.end(body);
    };

    if (u.pathname === DOCS_MCP_PATH) {
      if (req.method !== 'POST') {
        entry.served = `mcp:${req.method} (not supported)`;
        return send(405, 'application/json', JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null }));
      }
      const body = await readBody(req);
      const messages = Array.isArray(body) ? body : [body];
      entry.served = `mcp:${messages.map((m: any) => m?.method ?? 'response').join(',')}`;
      const server = docsMcpServer(snap, (served, detail) => {
        if (served !== 'mcp:tools/list') entry.served = served;
        if (detail) entry.detail = detail;
      });
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on('close', () => {
        entry.status = res.statusCode;
        void transport.close();
        void server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
      entry.status = res.statusCode;
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'application/json', JSON.stringify({ message: 'Method Not Allowed' }));
    const hit = snap.resolve(`GET ${url}`);
    if (!hit) return send(404, 'application/json', JSON.stringify({ message: 'Not Found', documentation_url: 'knowledge mirror: not in the recorded snapshot' }));
    entry.served = hit.via;
    const meta = snap.manifest.http[hit.key]!;
    send(200, meta.contentType || 'application/octet-stream', req.method === 'HEAD' ? '' : snap.body(hit.key));
  };

  const http: HttpServer = createServer((req, res) => {
    handle(req, res).catch((error) => {
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ message: `knowledge mirror error: ${(error as Error).message}` }));
      log.push({ seq: ++seq, method: req.method ?? '?', url: req.url ?? '', status: 500, served: 'error', detail: (error as Error).message });
    });
  });
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  const addr = http.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    log,
    close: () => new Promise<void>((resolve) => {
      http.closeAllConnections?.();
      http.close(() => resolve());
    }),
  };
}

export { Snapshot as KnowledgeSnapshot, PassageIndex };
