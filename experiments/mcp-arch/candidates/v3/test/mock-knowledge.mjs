// Stub of the harness knowledge mirror for verify.mjs. It serves original-host paths under a
// host prefix, like the real mirror: /docs.vapi.ai/_mcp/server (a Fern-like docs MCP server),
// /api.github.com/repos/VapiAI/skills/... and /raw.githubusercontent.com/VapiAI/skills/...
import http from 'node:http';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';

export const REVISION = 'a'.repeat(40);
export const PAGE = 'https://docs.vapi.ai/calls/assistant-based-warm-transfer';
export const LONG_PAGE = 'https://docs.vapi.ai/long-page';
export const LONG_MARKDOWN = `${'a'.repeat(7_999)}📞\n${'b'.repeat(3_000)}`;
export const SKILL_CONTENT = '---\nname: simulations\ndescription: Test a voice agent with simulated callers.\n---\n# Simulations\nWrite pass/fail criteria.\n';
const OTHER_SKILL = '---\nname: create-assistant\ndescription: Build an assistant.\n---\n# Create assistant\n';
const CITATION = `[^1]: ${PAGE}`;
export const LONG_ANSWER = `Use the transfer guide.[^1]\n\n${'Evidence. '.repeat(2_000)}\n\n${CITATION}`;

export function startKnowledgeMirror() {
  const log = [];       // every HTTP request: { method, path, authorization }
  const docsCalls = []; // docs MCP tools/call: { name, arguments }
  const state = { docsHttpError: false };
  const hit = (url, title) => ({ url, title, excerpt: `About ${title}.` });

  function docsServer() {
    const s = new McpServer({ name: 'fern-docs-stub', version: '1' });
    const record = (name, args) => { docsCalls.push({ name, arguments: args }); };
    s.registerTool('searchDocs', { inputSchema: { query: z.string(), topK: z.number().optional() } }, async args => {
      record('searchDocs', args);
      if (args.query === 'explode') return { isError: true, content: [{ type: 'text', text: 'Unexpected upstream error' }] };
      if (args.query === 'nothing') return { content: [], structuredContent: { results: [] } };
      return { content: [], structuredContent: { results: [hit(`${PAGE}#settings`, 'Warm transfer'), hit('https://evil.example.com/x', 'Off-site')] } };
    });
    s.registerTool('keywordSearch', { inputSchema: { query: z.string(), topK: z.number().optional(), additionalQueries: z.array(z.string()).optional(), includeExcerpts: z.boolean().optional() } }, async args => {
      record('keywordSearch', args);
      return { content: [], structuredContent: { results: [hit(PAGE, 'Warm transfer'), hit(LONG_PAGE, 'Long'), hit('https://docs.vapi.ai.evil.com/x', 'Lookalike')] } };
    });
    s.registerTool('fetchPage', { inputSchema: { path: z.string() } }, async args => {
      record('fetchPage', args);
      if (args.path.startsWith(LONG_PAGE)) return { content: [{ type: 'text', text: LONG_MARKDOWN }], structuredContent: { url: LONG_PAGE } };
      if (args.path.startsWith(PAGE)) return { content: [{ type: 'text', text: '# Warm transfer\n\nPrerequisites: a destination.' }], structuredContent: { url: PAGE } };
      return { content: [{ type: 'text', text: `Fetch failed: no page found at ${args.path}` }] };
    });
    s.registerTool('askDocs', { inputSchema: { query: z.string() } }, async args => {
      record('askDocs', args);
      if (args.query === 'unsourced') return { content: [{ type: 'text', text: 'This answer lacks sources.' }] };
      return { content: [{ type: 'text', text: LONG_ANSWER }] };
    });
    return s;
  }

  const tree = { truncated: false, tree: [
    { type: 'blob', mode: '100644', path: 'simulations/SKILL.md' },
    { type: 'blob', mode: '100644', path: 'simulations/references/criteria.md' },
    { type: 'blob', mode: '100644', path: 'simulations/references/moved.md' },
    { type: 'blob', mode: '100644', path: 'simulations/logo.png' },
    { type: 'blob', mode: '100644', path: 'create-assistant/SKILL.md' },
    { type: 'blob', mode: '100644', path: 'README.md' },
  ] };
  const raw = {
    'simulations/SKILL.md': SKILL_CONTENT,
    'simulations/references/criteria.md': '# Criteria\nEach criterion is a yes/no question.\n',
    'create-assistant/SKILL.md': OTHER_SKILL,
  };
  const json = (res, status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    log.push({ method: req.method, path: url.pathname + url.search, authorization: req.headers.authorization });
    if (url.pathname === '/docs.vapi.ai/_mcp/server') {
      if (state.docsHttpError) return json(res, 500, { error: 'internal diagnostic: db-7.internal down' });
      let body;
      if (req.method === 'POST') { let t = ''; for await (const c of req) t += c; body = t ? JSON.parse(t) : undefined; }
      const s = docsServer();
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on('close', () => { transport.close(); s.close(); });
      await s.connect(transport);
      return transport.handleRequest(req, res, body);
    }
    const api = '/api.github.com/repos/VapiAI/skills';
    if (url.pathname === `${api}/commits/main`) return json(res, 200, { sha: REVISION });
    if (url.pathname === `${api}/git/trees/${REVISION}` && url.searchParams.get('recursive') === '1') return json(res, 200, tree);
    const rawPrefix = `/raw.githubusercontent.com/VapiAI/skills/${REVISION}/`;
    if (url.pathname.startsWith(rawPrefix)) {
      const p = decodeURIComponent(url.pathname.slice(rawPrefix.length));
      if (p === 'simulations/references/moved.md') { res.writeHead(302, { location: 'https://example.com/moved.md' }); return res.end(); }
      if (raw[p] !== undefined) { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end(raw[p]); }
    }
    json(res, 404, { message: 'Not Found' });
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}`, log, docsCalls, state })));
}
