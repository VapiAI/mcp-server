// Minimal mock of the Vapi API for verifying this candidate (the harness fixture is the real test bed).
// PATCH replaces each top-level field wholesale and null removes a field, like the real API.
import http from 'node:http';
import crypto from 'node:crypto';

export function startMock({ port = 0, token = 'test-token' } = {}) {
  const log = [];
  const now = () => new Date().toISOString();
  const id = () => crypto.randomUUID();
  const collections = {
    '/assistant': [], '/squad': [], '/tool': [], '/structured-output': [], '/call': [], '/file': [], '/phone-number': [],
    '/eval/simulation/personality': [], '/eval/simulation/scenario': [], '/eval/simulation/run': [], '/eval/simulation/suite': [], '/eval/simulation': [],
  };
  const paginated = new Set(['/eval/simulation/personality', '/eval/simulation/scenario', '/eval/simulation/run', '/eval/simulation/suite', '/eval/simulation', '/structured-output']);
  const add = (col, obj) => { const o = { id: id(), orgId: 'org-1', createdAt: now(), updatedAt: now(), ...obj }; collections[col].push(o); return o; };

  const prompt = 'You are Riley, the scheduling assistant for Wellness Partners. NONCE-7731. ' + 'Always confirm the patient name and date of birth before booking. '.repeat(110) + 'End of policy.';
  const assistant = add('/assistant', {
    name: 'Riley', firstMessage: 'Hi, this is Riley.', endCallMessage: 'Goodbye!',
    model: { provider: 'openai', model: 'gpt-4.1', temperature: 0.3, maxTokens: 250, toolIds: ['tool-a'], messages: [{ role: 'system', content: prompt }] },
    voice: { provider: '11labs', voiceId: 'burt', stability: 0.5 },
    transcriber: { provider: 'deepgram', model: 'nova-3', language: 'en' },
    analysisPlan: { summaryPlan: { messages: [{ role: 'system', content: 'Summarize the call. '.repeat(40) }] } },
  });
  for (const n of ['test-a', 'test-b', 'prod-main']) add('/assistant', { name: n, model: { provider: 'openai', model: 'gpt-4o', temperature: 0.7 } });
  add('/tool', { type: 'apiRequest', name: 'lookup_order', url: 'https://example.com/orders', method: 'GET', headers: { Authorization: 'Bearer sk-live-abcdefghijklmnop1234', 'content-type': 'application/json' }, messages: [{ type: 'request-start', content: 'Let me look that up.' }] });
  add('/squad', { name: 'Front desk', members: [{ assistantId: assistant.id, assistantOverrides: { model: { provider: 'openai', model: 'gpt-4.1', temperature: 0.1 } }, assistantDestinations: [] }] });
  add('/structured-output', { name: 'intent', type: 'ai', schema: { type: 'object', properties: { intent: { type: 'string' } } } });
  for (let i = 0; i < 45; i++) {
    const refund = i % 9 === 0;
    const transcript = Array.from({ length: 30 }, (_, t) => t % 2 ? `User: line ${t} ${refund && t === 15 ? 'I want a refund for my order' : 'something about scheduling'}` : `AI: reply ${t}`).join('\n');
    add('/call', { type: 'outboundPhoneCall', status: 'ended', endedReason: i % 3 ? 'customer-ended-call' : 'assistant-ended-call', assistantId: assistant.id, customer: { number: `+1555000${String(i).padStart(4, '0')}` }, cost: 0.12, artifact: { transcript, messages: transcript.split('\n').map(l => ({ role: l.startsWith('AI') ? 'bot' : 'user', message: l })) }, analysis: { summary: refund ? 'Caller asked for a refund.' : 'Scheduling call.' } });
  }

  const send = (res, status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    let raw = '';
    for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : undefined;
    if (url.pathname === '/__log') return send(res, 200, log);
    if (url.pathname === '/__state') return send(res, 200, collections);
    log.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), body });
    if (req.headers.authorization !== `Bearer ${token}`) return send(res, 401, { message: 'Unauthorized', statusCode: 401 });
    const col = Object.keys(collections).sort((a, b) => b.length - a.length).find(c => url.pathname === c || url.pathname.startsWith(c + '/') && url.pathname.split('/').length === c.split('/').length + 1);
    if (!col) return send(res, 404, { message: `Cannot ${req.method} ${url.pathname}`, error: 'Not Found', statusCode: 404 });
    const list = collections[col];
    const itemId = url.pathname === col ? undefined : url.pathname.slice(col.length + 1);
    if (!itemId) {
      if (req.method === 'GET') {
        let items = list.filter(x => !url.searchParams.get('assistantId') || x.assistantId === url.searchParams.get('assistantId'));
        const limit = Number(url.searchParams.get('limit') ?? 100);
        if (paginated.has(col)) {
          const page = Number(url.searchParams.get('page') ?? 1);
          const slice = items.slice((page - 1) * limit, page * limit);
          return send(res, 200, { results: slice, metadata: { itemsPerPage: limit, totalItems: items.length, currentPage: page, totalPages: Math.ceil(items.length / limit), hasNextPage: page * limit < items.length } });
        }
        return send(res, 200, items.slice(0, limit));
      }
      if (req.method === 'POST') {
        if (col === '/assistant' && body?.voice && !['11labs', 'openai', 'cartesia', 'vapi'].includes(body.voice.provider)) return send(res, 400, { message: ['voice.provider must be one of 11labs, openai, cartesia, vapi'], error: 'Bad Request', statusCode: 400 });
        return send(res, 201, add(col, { ...body, ...(col === '/call' ? { status: body?.schedulePlan ? 'scheduled' : 'queued' } : {}) }));
      }
    }
    const idx = list.findIndex(x => x.id === itemId);
    if (idx < 0) return send(res, 404, { message: 'Not found', statusCode: 404 });
    if (req.method === 'GET') return send(res, 200, list[idx]);
    if (req.method === 'DELETE') { const [gone] = list.splice(idx, 1); return send(res, 200, gone); }
    if (req.method === 'PATCH') {
      const o = { ...list[idx] };
      for (const [k, v] of Object.entries(body ?? {})) { if (v === null) delete o[k]; else o[k] = v; }
      o.updatedAt = now();
      list[idx] = o;
      return send(res, 200, o);
    }
    send(res, 405, { message: 'Method not allowed' });
  });
  return new Promise(resolve => server.listen(port, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}`, log, collections, token })));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  startMock({ port: Number(process.env.PORT ?? 4010) }).then(m => console.error(`mock Vapi on ${m.url} (token ${m.token})`));
}
