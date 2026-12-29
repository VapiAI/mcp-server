import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

const executable = process.platform === 'win32' ? 'vapi-mcp.exe' : 'vapi-mcp';
export const binary = fileURLToPath(new URL(`../target/debug/${executable}`, import.meta.url));

// A private loopback target for the real CLI and the two public reference clients.
export async function startFixture() {
  const token = randomUUID();
  const assistant = {
    id: randomUUID(), orgId: randomUUID(), name: 'Harbor Dental Receptionist',
    firstMessage: 'Hello', voicemailMessage: '', latestVersion: undefined as string | undefined,
    model: { provider: 'openai', model: 'gpt-4o', maxTokens: 300,
      messages: [{ role: 'system', content: 'Greet the caller.' }] },
  };
  const versions = new Map<string, object>();
  function publishAssistantVersion(version: string, overrides: object = {}) {
    const snapshot = structuredClone(assistant);
    delete snapshot.latestVersion;
    versions.set(version, {...snapshot, id: randomUUID(), assistantId: assistant.id, version, ...overrides});
    assistant.latestVersion = version;
  }
  const tool = { id: randomUUID(), type: 'function', function: {
    name: 'lookup', description: 'Check', parameters: { type: 'object', properties: {} },
  } };
  const calls = Array.from({ length: 41 }, (_, i) => ({
    id: randomUUID(), artifact: { transcript: i % 10 === 0 ? 'Refund please' : 'Hi' },
  }));
  const log: { method?: string; path: string; query: Record<string,string>; body: unknown; status: number }[] = [];
  const server = createServer(async (req, res) => {
    const { pathname, searchParams } = new URL(req.url!, 'http://localhost');
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = raw && JSON.parse(raw);
    function send(value: unknown, status = 200) {
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value));
    }
    if (pathname === '/docs.vapi.ai/_mcp/server') {
      if (!body || body.id === undefined) return void res.writeHead(202).end();
      const result = body.method === 'initialize'
        ? { protocolVersion: body.params.protocolVersion, capabilities: { tools: {} }, serverInfo: {name:'docs', version:'1'} }
        : { content: [{ type: 'text', text: body.params.arguments.query }] };
      return send({ jsonrpc: '2.0', id: body.id, result });
    }
    if (pathname.endsWith('/commits/main')) return send({sha:'a'.repeat(40)});
    if (pathname.includes('/git/trees/')) return send({tree:[{mode:'100644', type:'blob', path:'create-squad/SKILL.md'}]});
    if (pathname.endsWith('/create-squad/SKILL.md')) return void res.end('create-squad');
    if (req.headers.authorization !== 'Bearer ' + token) return send({},401);
    const event = { method:req.method, path: pathname, query:Object.fromEntries(searchParams), body, status:200 };
    log.push(event);
    if (pathname === '/assistant') return send([assistant]);
    const versionPrefix = `/assistant/${assistant.id}/versions/`;
    if (pathname.startsWith(versionPrefix) && req.method === 'GET') {
      const version = versions.get(pathname.slice(versionPrefix.length));
      if (version) return send(version);
      event.status = 404;
      return send({message: 'Version not found'}, 404);
    }
    if (pathname === '/call' && req.method === 'POST') {
      if (body.assistantId !== assistant.id || !versions.has(body.assistantVersion)) {
        event.status = 400;
        return send({message: 'A published assistant version is required'}, 400);
      }
      return send({id:randomUUID()},201);
    }
    if (pathname === '/call') return send(calls.slice(0,Number(searchParams.get('limit') ?? 10)));
    if (pathname === '/structured-output') return send({
      results: [{ id: randomUUID() }], metadata: { currentPage: 2, itemsPerPage: 1, totalItems: 3 },
    });
    const record = [assistant,tool].find(item => pathname === (item === tool ? '/tool/' : '/assistant/') + item.id);
    if (!record) {
      event.status = 404;
      return send({ message: 'Not found' }, 404);
    }
    if (req.method === 'PATCH') Object.assign(record,body);
    send(record);
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('No loopback port');
  return { url:'http://127.0.0.1:' + address.port, token, assistant, publishAssistantVersion, tool, calls, log,
    close: () => { server.closeAllConnections(); server.close(); } };
}
