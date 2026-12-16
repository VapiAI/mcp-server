// Tiny stand-in for the Vapi API, used only to verify the Fern candidates by hand.
// The real comparison uses the harness fixture; this exists so the candidate can be
// checked before (or without) the harness. Semantics copied from the contract:
//   - Bearer token must match MOCK_TOKEN.
//   - PATCH replaces every top-level field it receives; `null` deletes the field.
//   - Unknown routes -> 404. Every request is appended to `log` (GET /__log to read).
// Usage: MOCK_TOKEN=t node mock-upstream.mjs [port]   (binds 127.0.0.1)
import http from 'node:http';
import { randomUUID } from 'node:crypto';

const token = process.env.MOCK_TOKEN ?? 'test-token';
const port = Number(process.argv[2] ?? 0);
const log = [];
const longPrompt = 'You are Riley, the scheduling assistant for Wellness Partners. NONCE-7f3a. ' +
  'Always confirm the caller name and date of birth before discussing appointments. '.repeat(80);

const store = {
  assistant: new Map(),
  tool: new Map(),
  call: new Map(),
  squad: new Map(),
};
const now = () => new Date().toISOString();
function put(kind, obj) {
  const rec = { id: randomUUID(), orgId: 'org-1', createdAt: now(), updatedAt: now(), ...obj };
  store[kind].set(rec.id, rec);
  return rec;
}
put('tool', { type: 'apiRequest', name: 'lookup_order', function: { name: 'lookup_order' }, url: 'https://example.test/orders', method: 'GET', messages: [{ type: 'request-start', content: 'One moment while I look that up.' }] });
const toolId = [...store.tool.keys()][0];
put('assistant', {
  name: 'Riley',
  firstMessage: 'Hi, this is Riley. How can I help?',
  endCallMessage: 'Goodbye!',
  voice: { provider: 'vapi', voiceId: 'Elliot', speed: 1.1 },
  transcriber: { provider: 'deepgram', model: 'nova-3', language: 'en', smartFormat: true },
  model: { provider: 'openai', model: 'gpt-4.1', temperature: 0.3, maxTokens: 250, toolIds: [toolId], messages: [{ role: 'system', content: longPrompt }] },
});
put("squad", { name: "Front desk", members: [{ assistantId: "A1", assistantOverrides: { model: { provider: "openai", model: "gpt-4.1", temperature: 0.2 } } }, { assistantId: "A2", assistantDestinations: [{ type: "assistant", assistantName: "Billing" }] }] });
put('call', {
  type: 'outboundPhoneCall', status: 'ended', endedReason: 'customer-ended-call',
  assistantId: [...store.assistant.keys()][0],
  customer: { number: '+15555550100' },
  transcript: 'AI: Hi, this is Riley.\nUser: I need a refund for my last visit.\n'.repeat(200),
  messages: Array.from({ length: 300 }, (_, i) => ({ role: i % 2 ? 'user' : 'bot', message: `turn ${i} `.repeat(20), time: i })),
  analysis: { summary: 'Caller asked for a refund.', successEvaluation: 'true' },
});

function send(res, status, body) {
  const text = body === undefined ? '' : JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(text);
}

const server = http.createServer(async (req, res) => {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/__log') return send(res, 200, log);
  let body;
  try { body = raw ? JSON.parse(raw) : undefined; } catch { body = raw; }
  log.push({ method: req.method, path: url.pathname, query: url.search, body, auth: req.headers.authorization, contentType: req.headers['content-type'] });
  if (req.headers.authorization !== `Bearer ${token}`) return send(res, 401, { message: 'Invalid token', statusCode: 401 });
  const m = url.pathname.match(/^\/(assistant|tool|call|squad)(?:\/([^/]+))?$/);
  if (!m) return send(res, 404, { message: `Cannot ${req.method} ${url.pathname}`, error: 'Not Found', statusCode: 404 });
  const [, kind, id] = m;
  const coll = store[kind];
  if (!id) {
    if (req.method === 'GET') return send(res, 200, [...coll.values()]);
    if (req.method === 'POST') return send(res, 201, put(kind, body ?? {}));
  } else {
    const rec = coll.get(id);
    if (!rec) return send(res, 404, { message: `Couldn't find ${kind}`, error: 'Not Found', statusCode: 404 });
    if (req.method === 'GET') return send(res, 200, rec);
    if (req.method === 'DELETE') { coll.delete(id); return send(res, 200, rec); }
    if (req.method === 'PATCH') {
      for (const [k, v] of Object.entries(body ?? {})) {
        if (v === null) delete rec[k]; else rec[k] = v; // top-level replace, like the real API
      }
      rec.updatedAt = now();
      return send(res, 200, rec);
    }
  }
  send(res, 404, { message: 'Not Found', statusCode: 404 });
});
server.listen(port, '127.0.0.1', () => {
  console.log(JSON.stringify({ url: `http://127.0.0.1:${server.address().port}`, assistantId: [...store.assistant.keys()][0], toolId, callId: [...store.call.keys()][0], squadId: [...store.squad.keys()][0] }));
});
