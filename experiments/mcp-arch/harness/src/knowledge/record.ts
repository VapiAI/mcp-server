#!/usr/bin/env node
/**
 * Record step for the knowledge mirror (run once, by hand; trials never touch the network):
 *
 *   npm run record-knowledge                 # fetch everything in sources.json into knowledge-snapshot/
 *   npm run record-knowledge -- --only-missing   # keep what is recorded, fetch only new entries
 *
 * Fetches only public content with plain unauthenticated requests: GETs to docs.vapi.ai (llms.txt
 * indexes and `.md` pages), api.github.com/repos/VapiAI/skills (one pinned commit and its tree),
 * raw.githubusercontent.com/VapiAI/skills (every text file at that commit), and POSTs to the public
 * docs MCP endpoint (docs.vapi.ai/_mcp/server) that the repo's `ask_vapi_docs` tool calls
 * (initialize, tools/list, searchDocs). No credentials, cookies or identifying headers are sent:
 * the only headers are a generic User-Agent, Accept and (for MCP) Content-Type and protocol version.
 *
 * The skills repo is pinned to `skills.sha` in sources.json; the recorder never follows `main`.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { normalizeQuery, SNAPSHOT_DIR, type SnapshotManifest } from './snapshot.js';

const SOURCES = JSON.parse(readFileSync(path.join(import.meta.dirname, 'sources.json'), 'utf8'));
const USER_AGENT = 'mcp-arch-knowledge-recorder';
const PROTOCOL_VERSION = '2025-06-18';
const onlyMissing = process.argv.includes('--only-missing');

const manifestPath = path.join(SNAPSHOT_DIR, 'manifest.json');
const previous: SnapshotManifest | null = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : null;
const manifest: SnapshotManifest = onlyMissing && previous
  ? { ...previous, failures: [] }
  : { recordedAt: '', userAgent: USER_AGENT, skills: { repo: SOURCES.skills.repo, sha: SOURCES.skills.sha, files: 0 }, http: {}, aliases: {}, prefixAliases: {}, mcp: {}, failures: [] };
manifest.recordedAt = new Date().toISOString();

const sha256 = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** `host/path?query` → a file path under SNAPSHOT_DIR/files. */
function fileFor(host: string, pathname: string, search: string): string {
  const clean = pathname.replace(/^\/+/, '').split('/').map((s) => decodeURIComponent(s).replace(/[^A-Za-z0-9._-]/g, '_')).join('/') || '_index';
  return path.join('files', host, `${clean}${search ? `@${search.slice(1).replace(/[^A-Za-z0-9._=-]/g, '_')}` : ''}`);
}

async function get(url: string, accept: string): Promise<{ status: number; contentType: string; body: Buffer } | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: accept }, redirect: 'manual', signal: AbortSignal.timeout(30_000) });
      const body = Buffer.from(await res.arrayBuffer());
      return { status: res.status, contentType: res.headers.get('content-type') ?? '', body };
    } catch (error) {
      if (attempt === 2) {
        manifest.failures.push({ url, error: (error as Error).message });
        return null;
      }
      await sleep(1000 * (attempt + 1));
    }
  }
  return null;
}

/** GET a public URL and store it under its original host/path. Returns the body (2xx only). */
async function record(url: string, accept = '*/*', bodyTransform?: (b: Buffer) => Buffer): Promise<Buffer | null> {
  const u = new URL(url);
  const key = `GET ${u.host}${u.pathname}${u.search}`;
  if (onlyMissing && manifest.http[key]) return readFileSync(path.join(SNAPSHOT_DIR, manifest.http[key]!.file));
  const res = await get(url, accept);
  if (!res) return null;
  if (res.status < 200 || res.status >= 300) {
    manifest.failures.push({ url, status: res.status });
    return null;
  }
  const body = bodyTransform ? bodyTransform(res.body) : res.body;
  const file = fileFor(u.host, u.pathname, u.search);
  mkdirSync(path.dirname(path.join(SNAPSHOT_DIR, file)), { recursive: true });
  writeFileSync(path.join(SNAPSHOT_DIR, file), body);
  manifest.http[key] = { file, status: res.status, contentType: res.contentType, bytes: body.length, sha256: sha256(body) };
  return body;
}

/** One JSON-RPC request to the docs MCP endpoint (stateless; the server issues no session id). */
async function mcp(endpoint: string, method: string, params: unknown): Promise<any> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'User-Agent': USER_AGENT, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': PROTOCOL_VERSION },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        redirect: 'manual',
        signal: AbortSignal.timeout(60_000),
      });
      const text = await res.text();
      if (res.status !== 200) throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
      const json = res.headers.get('content-type')?.includes('text/event-stream')
        ? text.split('\n').filter((l) => l.startsWith('data:')).map((l) => JSON.parse(l.slice(5))).find((m) => m.id === 1)
        : JSON.parse(text);
      if (!json || json.error) throw new Error(`JSON-RPC error: ${JSON.stringify(json?.error ?? 'no response')}`);
      return json.result;
    } catch (error) {
      if (attempt === 2) throw error;
      await sleep(1500 * (attempt + 1));
    }
  }
}

async function recordSkills() {
  const { repo, sha, textFile } = SOURCES.skills;
  const api = `https://api.github.com/repos/${repo}`;
  // The commit response carries author and committer names and emails; keep only what a client
  // needs to pin the snapshot (sha, tree, message, dates).
  const trimCommit = (b: Buffer) => {
    const c = JSON.parse(b.toString('utf8'));
    return Buffer.from(JSON.stringify({ sha: c.sha, node_id: c.node_id, url: c.url, html_url: c.html_url, commit: { message: c.commit?.message, tree: c.commit?.tree, author: { date: c.commit?.author?.date }, committer: { date: c.commit?.committer?.date } }, parents: c.parents?.map((p: any) => ({ sha: p.sha })) }, null, 2));
  };
  const commit = await record(`${api}/commits/${sha}`, 'application/vnd.github+json', trimCommit);
  if (!commit || JSON.parse(commit.toString()).sha !== sha) throw new Error(`could not record skills commit ${sha}`);
  manifest.aliases[`GET api.github.com/repos/${repo}/commits/main`] = `GET api.github.com/repos/${repo}/commits/${sha}`;
  manifest.aliases[`GET api.github.com/repos/${repo}/commits/HEAD`] = `GET api.github.com/repos/${repo}/commits/${sha}`;
  const treeBody = await record(`${api}/git/trees/${sha}?recursive=1`, 'application/vnd.github+json');
  if (!treeBody) throw new Error('could not record the skills tree');
  manifest.aliases[`GET api.github.com/repos/${repo}/git/trees/main?recursive=1`] = `GET api.github.com/repos/${repo}/git/trees/${sha}?recursive=1`;
  const tree = JSON.parse(treeBody.toString('utf8'));
  if (tree.truncated) throw new Error('skills tree is truncated');
  const re = new RegExp(textFile, 'i');
  const blobs: string[] = tree.tree.filter((e: any) => e.type === 'blob' && re.test(e.path)).map((e: any) => e.path);
  let n = 0;
  for (const p of blobs) {
    const encoded = p.split('/').map(encodeURIComponent).join('/');
    if (await record(`https://raw.githubusercontent.com/${repo}/${sha}/${encoded}`, 'text/plain')) n++;
  }
  manifest.prefixAliases[`GET raw.githubusercontent.com/${repo}/main/`] = `GET raw.githubusercontent.com/${repo}/${sha}/`;
  manifest.prefixAliases[`GET raw.githubusercontent.com/${repo}/HEAD/`] = `GET raw.githubusercontent.com/${repo}/${sha}/`;
  manifest.skills = { repo, sha, files: n };
  console.error(`skills: ${repo}@${sha.slice(0, 12)}, ${n}/${blobs.length} text files`);
}

async function recordDocs() {
  const { origin, index, sections, pages } = SOURCES.docs;
  const host = new URL(origin).host;
  const pageUrls = new Set<string>(pages.map((p: string) => `${origin}/${p}`));
  const indexBody = await record(`${origin}/${index}`, 'text/plain');
  if (!indexBody) throw new Error('could not record docs llms.txt');
  const linked = (text: string) => [...text.matchAll(/\]\((https:\/\/[^)\s]+)\)/g)].map((m) => m[1]!).filter((u) => new URL(u).host === host);
  for (const section of sections as string[]) {
    const body = await record(`${origin}/${section}/llms.txt`, 'text/plain');
    if (!body) continue;
    for (const u of linked(body.toString('utf8'))) if (u.endsWith('.md')) pageUrls.add(u);
  }
  // Section indexes the top index links but we did not choose: record the index pages themselves
  // (small), so a candidate that browses llms.txt finds every section listed, not a 404.
  for (const u of linked(indexBody.toString('utf8'))) if (u.endsWith('/llms.txt')) await record(u, 'text/plain');
  let ok = 0;
  for (const u of [...pageUrls].sort()) if (await record(u, 'text/markdown')) ok++;
  console.error(`docs: ${ok}/${pageUrls.size} pages`);
}

async function recordDocsMcp() {
  const { origin, mcpEndpoint, searches, searchTopK } = SOURCES.docs;
  const endpoint = `${origin}/${mcpEndpoint}`;
  const key = `${new URL(endpoint).host}${new URL(endpoint).pathname}`;
  const prev = manifest.mcp[key];
  const entry = (manifest.mcp[key] = {
    initialize: onlyMissing && prev?.initialize ? prev.initialize : await mcp(endpoint, 'initialize', { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: USER_AGENT, version: '1.0.0' } }),
    toolsList: onlyMissing && prev?.toolsList ? prev.toolsList : await mcp(endpoint, 'tools/list', {}),
    calls: onlyMissing && prev?.calls ? prev.calls : [],
  });
  const plan: Array<{ tool: string; key: string; args: Record<string, unknown> }> = [
    ...(searches as string[]).map((query) => ({ tool: 'searchDocs', key: query, args: { query, topK: searchTopK } })),
    // Recorded with excerpts; the mirror strips them when a request does not ask for them.
    ...((SOURCES.docs.keywordSearches ?? []) as string[]).map((query) => ({ tool: 'keywordSearch', key: query, args: { query, topK: searchTopK, includeExcerpts: true } })),
    ...((SOURCES.docs.askDocs ?? []) as string[]).map((query) => ({ tool: 'askDocs', key: query, args: { query } })),
    // fetchPage returns the page's `.md` text verbatim (checked below); these few are recorded to prove it.
    ...((SOURCES.docs.fetchPages ?? []) as string[]).map((p) => ({ tool: 'fetchPage', key: p, args: { path: p } })),
  ];
  for (const { tool, key, args } of plan) {
    const normalized = tool === 'fetchPage' ? key : normalizeQuery(key);
    if (entry.calls.some((c) => c.tool === tool && c.normalizedQuery === normalized)) continue;
    const result = await mcp(endpoint, 'tools/call', { name: tool, arguments: args });
    const file = path.join('mcp', new URL(endpoint).host, tool, `${normalized.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60)}-${sha256(normalized).slice(0, 8)}.json`);
    mkdirSync(path.dirname(path.join(SNAPSHOT_DIR, file)), { recursive: true });
    writeFileSync(path.join(SNAPSHOT_DIR, file), `${JSON.stringify(result, null, 2)}\n`);
    entry.calls.push({ tool, arguments: args, normalizedQuery: normalized, file });
    if (tool === 'fetchPage') {
      const md = manifest.http[`GET ${new URL(key).host}${new URL(key).pathname}.md`];
      const same = md && readFileSync(path.join(SNAPSHOT_DIR, md.file), 'utf8') === result?.content?.[0]?.text;
      if (!same) manifest.failures.push({ url: key, error: 'fetchPage text differs from the recorded .md page (or the page was not recorded)' });
    }
    await sleep(250);
  }
  const count = (t: string) => entry.calls.filter((c) => c.tool === t).length;
  console.error(`docs MCP: initialize, tools/list (${entry.toolsList.tools.length} tools), searchDocs ${count('searchDocs')}, keywordSearch ${count('keywordSearch')}, askDocs ${count('askDocs')}, fetchPage ${count('fetchPage')}`);
}

async function main() {
  mkdirSync(SNAPSHOT_DIR, { recursive: true });
  await recordSkills();
  await recordDocs();
  await recordDocsMcp();
  const total = Object.values(manifest.http).reduce((a, e) => a + e.bytes, 0);
  manifest.http = Object.fromEntries(Object.entries(manifest.http).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  console.error(`snapshot: ${Object.keys(manifest.http).length} HTTP entries (${(total / 1024).toFixed(0)} KB), ${manifest.failures.length} failures → ${path.relative(process.cwd(), SNAPSHOT_DIR)}`);
  for (const f of manifest.failures) console.error(`  failed: ${f.url} ${f.status ?? f.error}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack : error);
  process.exitCode = 1;
});
