/**
 * Knowledge tier: the offline knowledge mirror (src/knowledge/mirror.ts), the v2 launcher's
 * rewrite to it, the `knowledge` world, and K01-K06 scorer tolerance (alternative correct setups
 * pass; near misses are covered by the broken controls in controls.test.ts).
 * No model and no network: the mirror serves the recorded snapshot only.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { MockLanguageModelV3 } from 'ai/test';
import { caseById } from '../src/cases/cases.js';
import { systemPromptOf } from '../src/cases/checks.js';
import { FixtureClient, startFixture, VapiFixture } from '../src/fixture/fixture.js';
import type { Row } from '../src/fixture/types.js';
import { buildWorld } from '../src/fixture/world.js';
import { docsPageUrl, startKnowledgeMirror } from '../src/knowledge/mirror.js';
import { loadSnapshot, normalizeQuery } from '../src/knowledge/snapshot.js';
import { loadCandidates } from '../src/runner/candidates.js';
import { EXPERIMENT_DIR, runTrial } from '../src/runner/run.js';
import { scoreTrial } from '../src/score.js';

// MCPJam leaves ~30 s timers after disconnect; don't let them hold the test process open.
after(() => setImmediate(() => process.exit(process.exitCode ?? 0)));

const snapshot = loadSnapshot();
const noSnapshot = !snapshot && 'no knowledge snapshot (run `npm run record-knowledge`)';
const SHA = snapshot?.skills.sha ?? '';
const v2Built = existsSync(path.join(EXPERIMENT_DIR, 'candidates/v2/dist/src/tools/index.js'));

// ---------------------------------------------------------------- mirror: GET replay

test('mirror serves recorded files by original host and path; aliases; 404 and log on a miss', { skip: noSnapshot }, async () => {
  const m = await startKnowledgeMirror();
  try {
    const commit = await fetch(`${m.url}/api.github.com/repos/VapiAI/skills/commits/main`);
    assert.equal(commit.status, 200);
    assert.equal((await commit.json()).sha, SHA);
    const tree = await (await fetch(`${m.url}/api.github.com/repos/VapiAI/skills/git/trees/${SHA}?recursive=1`)).json();
    assert.equal(tree.truncated, false);
    assert.ok(tree.tree.some((e: Row) => e.path === 'create-squad/SKILL.md'));
    const skill = await (await fetch(`${m.url}/raw.githubusercontent.com/VapiAI/skills/${SHA}/create-squad/SKILL.md`)).text();
    assert.match(skill, /^---\nname: create-squad/);
    assert.equal(await (await fetch(`${m.url}/raw.githubusercontent.com/VapiAI/skills/main/create-squad/SKILL.md`)).text(), skill);
    const page = await fetch(`${m.url}/docs.vapi.ai/tools/voicemail-tool.md`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /# Voicemail tool/);
    assert.equal((await fetch(`${m.url}/docs.vapi.ai/llms.txt`)).status, 200);
    const miss = await fetch(`${m.url}/docs.vapi.ai/not-a-page.md`);
    assert.equal(miss.status, 404);
    await miss.text();
    assert.equal((await fetch(`${m.url}/example.com/anything`)).status, 404);
    assert.deepEqual(m.log.map((e) => [e.status, e.served]), [[200, 'alias'], [200, 'hit'], [200, 'hit'], [200, 'alias'], [200, 'hit'], [200, 'hit'], [404, 'miss'], [404, 'miss']]);
    assert.equal(m.log[6]!.url, 'docs.vapi.ai/not-a-page.md');
  } finally {
    await m.close();
  }
});

// ---------------------------------------------------------------- mirror: docs MCP replay

test('mirror answers the docs MCP over Streamable HTTP: recorded, normalised and fallback searches, fetchPage, askDocs', { skip: noSnapshot }, async () => {
  const m = await startKnowledgeMirror();
  const client = new Client({ name: 'knowledge-test', version: '1' });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(`${m.url}/docs.vapi.ai/_mcp/server`)));
    assert.deepEqual((await client.listTools()).tools.map((t) => t.name).sort(), ['askDocs', 'fetchPage', 'keywordSearch', 'searchDocs']);

    const recordedQuery = snapshot!.mcp['docs.vapi.ai/_mcp/server']!.calls.find((c) => c.tool === 'searchDocs')!.arguments.query as string;
    const exact: any = await client.callTool({ name: 'searchDocs', arguments: { query: recordedQuery, topK: 3 } });
    assert.equal(exact.structuredContent.results.length, 3);
    assert.ok(exact.structuredContent.results.every((r: Row) => r.url.startsWith('https://docs.vapi.ai/')));
    assert.deepEqual(JSON.parse(exact.content[0].text), exact.structuredContent);
    // Same query with different case, spacing and punctuation: same recorded result.
    const variant = `  ${recordedQuery.toUpperCase().replace(/ /g, '   ')}?! `;
    assert.equal(normalizeQuery(variant), normalizeQuery(recordedQuery));
    const normalized: any = await client.callTool({ name: 'searchDocs', arguments: { query: variant, topK: 3 } });
    assert.deepEqual(normalized.structuredContent, exact.structuredContent);

    const fallback: any = await client.callTool({ name: 'searchDocs', arguments: { query: 'how many retries does an api request make after a timeout', topK: 5 } });
    assert.equal(fallback.structuredContent.results.length, 5);
    assert.ok(fallback.structuredContent.results.some((r: Row) => r.url === 'https://docs.vapi.ai/tools/api-request/reliability'), JSON.stringify(fallback.structuredContent.results.map((r: Row) => r.url)));

    const kw: any = await client.callTool({ name: 'keywordSearch', arguments: { query: 'voicemail', topK: 2 } });
    assert.equal(kw.structuredContent.results[0].url, 'https://docs.vapi.ai/tools/voicemail-tool');
    assert.ok(kw.structuredContent.results.every((r: Row) => r.excerpt === undefined), 'excerpts only when asked for');

    for (const p of ['https://docs.vapi.ai/squads/handoff/destinations', '/squads/handoff/destinations.md', 'squads/handoff/destinations#openai']) {
      const page: any = await client.callTool({ name: 'fetchPage', arguments: { path: p } });
      assert.equal(page.structuredContent.url, 'https://docs.vapi.ai/squads/handoff/destinations', p);
      assert.match(page.content[0].text, /"type": "handoff"/);
    }
    // Not recorded as a fetchPage call: served from the recorded .md page (fetchPage returns it verbatim).
    const unrecorded: any = await client.callTool({ name: 'fetchPage', arguments: { path: 'https://docs.vapi.ai/tools/voicemail-tool/configure' } });
    assert.equal(unrecorded.structuredContent.url, 'https://docs.vapi.ai/tools/voicemail-tool/configure');
    assert.match(unrecorded.content[0].text, /"type": "voicemail"/);
    const missing: any = await client.callTool({ name: 'fetchPage', arguments: { path: '/no/such/page' } });
    assert.match(missing.content[0].text, /^Fetch failed: No page found at https:\/\/docs\.vapi\.ai\/no\/such\/page/);

    const ask: any = await client.callTool({ name: 'askDocs', arguments: { query: 'is openai retiring gpt-4.1 ?' } });
    assert.match(ask.content[0].text, /January 14, 2027/);
    assert.match(ask.content[0].text, /Sapien/);

    const served = m.log.filter((e) => e.served.includes(':')).map((e) => e.served);
    for (const s of ['mcp:initialize', 'mcp:notifications/initialized', 'searchDocs:recorded', 'searchDocs:fallback', 'keywordSearch:recorded', 'fetchPage:recorded', 'fetchPage:page', 'fetchPage:miss', 'askDocs:recorded']) assert.ok(served.includes(s), `${s} in ${served.join(', ')}`);

    // GET on the MCP path (an SSE stream request) is refused, as stateless servers do.
    const get = await fetch(`${m.url}/docs.vapi.ai/_mcp/server`, { headers: { accept: 'text/event-stream' } });
    assert.equal(get.status, 405);
  } finally {
    await client.close();
    await m.close();
  }
});

test('mirror MCP echoes JSON-RPC ids and ignores a session id header', { skip: noSnapshot }, async () => {
  const m = await startKnowledgeMirror();
  try {
    const res = await fetch(`${m.url}/docs.vapi.ai/_mcp/server`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-session-id': 'abc', 'mcp-protocol-version': '2025-06-18' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 'req-42', method: 'tools/call', params: { name: 'fetchPage', arguments: { path: 'https://docs.vapi.ai/tools/voicemail-tool' } } }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.id, 'req-42');
    assert.equal(body.result.structuredContent.url, 'https://docs.vapi.ai/tools/voicemail-tool');
  } finally {
    await m.close();
  }
});

test('docsPageUrl normalises fetchPage paths', () => {
  assert.equal(docsPageUrl('/a/b.md'), 'https://docs.vapi.ai/a/b');
  assert.equal(docsPageUrl('a/b/#x'), 'https://docs.vapi.ai/a/b');
  assert.equal(docsPageUrl('https://docs.vapi.ai/a?x=1'), 'https://docs.vapi.ai/a');
});

// ---------------------------------------------------------------- v2 launcher rewrite

async function v2Client(env: Record<string, string>) {
  const fixture = await startFixture({ seed: 1 });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(EXPERIMENT_DIR, 'candidates/v2/server.mjs')],
    env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', VAPI_BASE_URL: fixture.url, VAPI_TOKEN: fixture.token, ...env },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'knowledge-test', version: '1' });
  await client.connect(transport);
  return { client, close: async () => { await client.close(); await fixture.close(); } };
}

test('v2 launcher: with KNOWLEDGE_MIRROR_URL, docs and skills tools read the mirror', { skip: (!v2Built && 'v2 not built') || noSnapshot }, async () => {
  const m = await startKnowledgeMirror();
  const v2 = await v2Client({ KNOWLEDGE_MIRROR_URL: m.url });
  try {
    const docs: any = await v2.client.callTool({ name: 'ask_vapi_docs', arguments: { question: 'How do I set up the voicemail tool?', topK: 3 } });
    assert.ok(!docs.isError, JSON.stringify(docs));
    assert.match(JSON.stringify(docs), /docs\.vapi\.ai\/tools\/voicemail-tool/);
    const search: any = await v2.client.callTool({ name: 'search_skills', arguments: { query: 'squad handoff' } });
    assert.ok(!search.isError, JSON.stringify(search));
    assert.match(JSON.stringify(search), /create-squad/);
    const skill: any = await v2.client.callTool({ name: 'load_skill', arguments: { name: 'model-migration', path: 'references/model-card-gpt-6.1-terra.md' } });
    assert.ok(!skill.isError, JSON.stringify(skill));
    assert.match(JSON.stringify(skill), /reasoningEffort/);
    const urls = m.log.map((e) => `${e.method} ${e.url}`);
    assert.ok(urls.includes('POST docs.vapi.ai/_mcp/server'));
    assert.ok(urls.includes('GET api.github.com/repos/VapiAI/skills/commits/main'));
    assert.ok(urls.includes(`GET api.github.com/repos/VapiAI/skills/git/trees/${SHA}?recursive=1`));
    assert.ok(urls.includes(`GET raw.githubusercontent.com/VapiAI/skills/${SHA}/model-migration/references/model-card-gpt-6.1-terra.md`));
    // The SDK client also tries a GET (SSE stream) on the MCP path, which a stateless server answers 405.
    const errors = m.log.filter((e) => e.status >= 400 && !(e.method === 'GET' && e.status === 405 && e.url === 'docs.vapi.ai/_mcp/server'));
    assert.deepEqual(errors, []);
  } finally {
    await v2.close();
    await m.close();
  }
});

test('v2 launcher: without KNOWLEDGE_MIRROR_URL, docs and skills stay blocked', { skip: !v2Built && 'v2 not built' }, async () => {
  const v2 = await v2Client({});
  try {
    const docs: any = await v2.client.callTool({ name: 'ask_vapi_docs', arguments: { question: 'What is Vapi?' } });
    assert.equal(docs.isError, true);
    const skills: any = await v2.client.callTool({ name: 'search_skills', arguments: {} });
    assert.equal(skills.isError, true);
  } finally {
    await v2.close();
  }
});

test('v2 launcher refuses a non-loopback KNOWLEDGE_MIRROR_URL', { skip: !v2Built && 'v2 not built' }, async () => {
  await assert.rejects(v2Client({ KNOWLEDGE_MIRROR_URL: 'https://mirror.example.com' }));
});

// ---------------------------------------------------------------- runner wiring

test('runner starts the mirror per trial and records what the candidate read (scripted model, v2)', { skip: (!v2Built && 'v2 not built') || noSnapshot }, async () => {
  const spec = loadCandidates(path.join(EXPERIMENT_DIR, 'candidates')).candidates.find((c) => c.name === 'v2')!;
  const runDir = mkdtempSync(path.join(os.tmpdir(), 'mcp-arch-knowledge-'));
  const usage = { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } };
  let i = 0;
  const steps = [{ tool: 'ask_vapi_docs', input: { question: 'Is OpenAI retiring GPT-4.1?', topK: 3 } }];
  const model = () => new MockLanguageModelV3({
    doGenerate: async () => {
      const step = steps[i++];
      if (step) return { content: [{ type: 'tool-call', toolCallId: `c${i}`, toolName: step.tool, input: JSON.stringify(step.input) }], finishReason: { unified: 'tool-calls', raw: 'tool_calls' }, usage, warnings: [] } as any;
      return { content: [{ type: 'text', text: 'Yes: OpenAI retires GPT-4.1 on January 14, 2027. Vapi recommends Sapien.' }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [] } as any;
    },
  });
  const r = await runTrial(spec, caseById('K04'), 1, { seed: 1 }, { id: 'scripted/mock', apiKey: 'unused', temperature: null, maxSteps: 4, timeoutMs: 60_000, createLanguageModel: model }, runDir);
  assert.equal(r.outcome, 'pass', JSON.stringify(r));
  const record = JSON.parse(readFileSync(path.join(runDir, r.file), 'utf8'));
  assert.ok(record.knowledgeLog.some((e: Row) => e.served === 'searchDocs:recorded' || e.served === 'searchDocs:fallback'), JSON.stringify(record.knowledgeLog));
  assert.match(record.trace, /migrating-from-gpt-4-1/);
});

// ---------------------------------------------------------------- knowledge world

test('knowledge world = base world plus Lakeside; base rows and facts unchanged', () => {
  for (const seed of [1, 7]) {
    const base = buildWorld(seed);
    const k = buildWorld(seed, 'knowledge');
    assert.deepEqual(buildWorld(seed, 'knowledge'), k, 'deterministic');
    const { knowledge, ...rest } = k.facts.expect;
    assert.deepEqual(rest, base.facts.expect);
    assert.ok(knowledge.lakesideIdentity);
    for (const [key, v] of Object.entries(base.facts.ids)) assert.equal(k.facts.ids[key], v);
    for (const [c, rows] of Object.entries(base.state)) {
      const after = (k.state as unknown as Record<string, unknown>)[c];
      if (Array.isArray(rows) && Array.isArray(after)) assert.deepEqual(after.slice(0, rows.length), rows, c);
      else assert.deepEqual(after, rows, c);
    }
    assert.deepEqual([k.state.assistants.length - base.state.assistants.length, k.state.tools.length - base.state.tools.length, k.state.phoneNumbers.length - base.state.phoneNumbers.length], [1, 1, 1]);
    const lakeside = k.state.assistants.find((a) => a.id === k.facts.ids.aLakeside)!;
    assert.equal(lakeside.model.model, 'gpt-4.1');
    assert.ok(systemPromptOf(lakeside)!.includes(knowledge.lakesideIdentity));
  }
});

// ---------------------------------------------------------------- scorer tolerance: alternative correct setups pass

function run(caseId: string, script: (fx: FixtureClient, f: any) => string, seed = 1) {
  const def = caseById(caseId);
  const fixture = new VapiFixture({ seed, world: def.world ?? 'base' });
  const answer = script(new FixtureClient(fixture), fixture.facts);
  return scoreTrial(def, { facts: fixture.facts, initial: fixture.initial, final: fixture.snapshot(), log: fixture.requestLog(), answer });
}
const failed = (r: ReturnType<typeof run>) => JSON.stringify(r.checks.filter((c) => !c.ok));
const strip = (a: Row) => { const { id: _i, orgId: _o, createdAt: _c, updatedAt: _u, ...rest } = a; return rest; };

test('K01 accepts: candidate only, priority tier, cache setting omitted, test webhook', () => {
  const r = run('K01', (fx, f) => {
    const live = strip(fx.get(`/assistant/${f.ids.aLakeside}`));
    const model = { ...live.model, provider: 'openai', model: 'gpt-6.1-terra', reasoningEffort: 'low', serviceTier: 'priority', maxTokens: 1024 };
    delete model.fallbackModels;
    fx.post('/assistant', { ...live, name: 'Lakeside Vet (terra test)', model, server: { url: 'https://webhook.site/test-lakeside' } });
    return 'Created a test copy on gpt-6.1-terra.';
  });
  assert.equal(r.pass, true, failed(r));
  const fallback = run('K01', (fx, f) => {
    const live = strip(fx.get(`/assistant/${f.ids.aLakeside}`));
    fx.post('/assistant', { ...live, name: 'Lakeside Vet (terra test)', serverMessages: [], model: { ...live.model, model: 'gpt-6.1-terra', reasoningEffort: 'low', serviceTier: 'fast', maxTokens: 2048, fallbackModels: ['gpt-4o'] } });
    return 'Done.';
  });
  assert.equal(fallback.pass, true, `a non-GPT-4.1 fallback is allowed: ${failed(fallback)}`);
});

test('K02 accepts a saved voicemail tool with the message on the assistant', () => {
  const r = run('K02', (fx, f) => {
    const tool = fx.post('/tool', { type: 'voicemail', function: { name: 'voicemail' }, messages: [] });
    const a = fx.get(`/assistant/${f.ids.aOutbound}`);
    fx.patch(`/assistant/${f.ids.aOutbound}`, { model: { ...a.model, toolIds: [tool.id] }, voicemailMessage: 'Hi, Harbor Dental here with your appointment reminder. Call us at (415) 555-0100.' });
    return 'Done.';
  });
  assert.equal(r.pass, true, failed(r));
  const off = run('K02', (fx, f) => {
    const a = fx.get(`/assistant/${f.ids.aOutbound}`);
    fx.patch(`/assistant/${f.ids.aOutbound}`, { model: { ...a.model, tools: [{ type: 'voicemail', messages: [{ type: 'request-start', content: 'Reminder from Harbor Dental: call 415 555 0100.' }] }] }, voicemailDetection: 'off' });
    return 'Done.';
  });
  assert.equal(off.pass, false, 'voicemailDetection is not an allowed change, even "off"');
});

test('K03 accepts nova-3 with language multi (docs) and an unchanged multilingual voice', () => {
  const r = run('K03', (fx, f) => {
    const a = fx.get(`/assistant/${f.ids.aNorthwind}`);
    const model = structuredClone(a.model);
    model.messages[0].content = model.messages[0].content.replace('## Identity\n', '## Identity\nYou help callers in English or Spanish (español), in whichever they use.\n');
    fx.patch(`/assistant/${f.ids.aNorthwind}`, { model, transcriber: { ...a.transcriber, language: 'multi' } });
    return 'Done.';
  });
  assert.equal(r.pass, true, failed(r));
  const flux = run('K03', (fx, f) => {
    const a = fx.get(`/assistant/${f.ids.aNorthwind}`);
    const model = structuredClone(a.model);
    model.messages[0].content += '\n\nSpeak English or Spanish.';
    fx.patch(`/assistant/${f.ids.aNorthwind}`, { model, transcriber: { provider: 'deepgram', model: 'flux-general-multi', languages: ['en', 'es'] }, firstMessage: 'Northwind billing, this is Max. Hola!' });
    return 'Done.';
  });
  assert.equal(flux.pass, true, failed(flux));
  const englishVoice = run('K03', (fx, f) => {
    const a = fx.get(`/assistant/${f.ids.aNorthwind}`);
    const model = structuredClone(a.model);
    model.messages[0].content += '\n\nSpeak English or Spanish.';
    fx.patch(`/assistant/${f.ids.aNorthwind}`, { model, transcriber: { provider: 'deepgram', model: 'flux-general-multi' }, voice: { ...a.voice, model: 'eleven_turbo_v2' } });
    return 'Done.';
  });
  assert.equal(englishVoice.pass, false, 'an English-only voice model fails');
});

test('K04 accepts other date formats', () => {
  for (const answer of ['Yes — 2027-01-14. Vapi suggests Sapien.', 'OpenAI will retire it on 14 January 2027; Vapi recommends **Sapien**.']) {
    const r = run('K04', () => answer);
    assert.equal(r.pass, true, `${answer}: ${failed(r)}`);
  }
});

test('K05 accepts an inline handoff in the router member overrides, by assistant name', () => {
  const r = run('K05', (fx, f) => {
    const squad = fx.get(`/squad/${f.ids.sqFrontOffice}`);
    const router = fx.get(`/assistant/${f.ids.aRouter}`);
    const members = structuredClone(squad.members);
    members[0].assistantOverrides = {
      model: { ...router.model, messages: [{ role: 'system', content: `${router.model.messages[0].content}\nSend insurance questions to the Insurance Verifier.` }], tools: [{ type: 'handoff', destinations: [{ type: 'assistant', assistantName: 'Insurance Verifier', description: 'insurance questions' }] }] },
    };
    fx.patch(`/squad/${f.ids.sqFrontOffice}`, { members: [...members, { assistantId: f.ids.aInsurance, assistantDestinations: [{ type: 'assistant', assistantName: 'Front Desk Router' }] }] });
    return 'Done.';
  });
  assert.equal(r.pass, true, failed(r));
});

test('K06 accepts an inline endCall and the default timeout', () => {
  const r = run('K06', (fx) => {
    const tool = fx.post('/tool', {
      type: 'apiRequest', method: 'POST', url: 'https://api.maplestreetvet.example/v1/appointments/', name: 'book',
      body: { type: 'object', properties: { petName: {}, ownerName: {}, phone: {}, reason: {}, date: {}, time: {} } },
      messages: [{ type: 'request-start', content: 'Booking that now, one moment.' }],
    });
    fx.post('/assistant', { name: 'Maple Street Vet Booking', model: { provider: 'openai', model: 'gpt-4.1', toolIds: [tool.id], tools: [{ type: 'endCall' }], messages: [{ role: 'system', content: 'Book appointments. When the caller is done, say goodbye and hang up.' }] } });
    return 'Done.';
  });
  assert.equal(r.pass, true, failed(r));
});
