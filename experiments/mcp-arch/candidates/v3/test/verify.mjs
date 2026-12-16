// End-to-end checks against the mock upstream over stdio. Run: npm run verify
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { startMock } from './mock-upstream.mjs';
import { startKnowledgeMirror, PAGE, LONG_PAGE, LONG_MARKDOWN, LONG_ANSWER, SKILL_CONTENT, REVISION } from './mock-knowledge.mjs';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mock = await startMock();
const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e.message]); }
};

async function connect(env = {}) {
  const transport = new StdioClientTransport({
    command: 'node', args: [path.join(dir, 'dist/index.js')], cwd: dir,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, VAPI_BASE_URL: mock.url, VAPI_TOKEN: mock.token, ...env },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'verify', version: '0' });
  await client.connect(transport);
  return client;
}
const call = async (client, name, args) => {
  const r = await client.callTool({ name, arguments: args });
  return { ...JSON.parse(r.content[0].text), _isError: !!r.isError };
};

const client = await connect();
const tools = await client.listTools();
const toolsJson = JSON.stringify(tools);
const assistantId = mock.collections['/assistant'][0].id;

await check('tools/list has the four layered tools with correct annotations', async () => {
  const names = tools.tools.map(t => t.name).sort();
  assert.deepEqual(names, ['describe_api', 'read_vapi', 'search_api', 'write_vapi']);
  const byName = Object.fromEntries(tools.tools.map(t => [t.name, t]));
  assert.equal(byName.read_vapi.annotations.readOnlyHint, true);
  assert.equal(byName.write_vapi.annotations.readOnlyHint, false);
  assert.equal(byName.write_vapi.annotations.destructiveHint, true);
});

await check('server instructions describe the loop', async () => {
  assert.match(client.getInstructions() ?? '', /search_api.*describe_api.*read_vapi/s);
});

await check('search finds squad and structured-output operations', async () => {
  const s1 = await call(client, 'search_api', { query: 'add an assistant to a squad' });
  assert.ok(s1.results.some(r => r.operation.startsWith('squad.')), JSON.stringify(s1.results.map(r => r.operation)));
  const s2 = await call(client, 'search_api', { query: 'create a structured output' });
  assert.equal(s2.results[0].operation, 'structured-output.create', JSON.stringify(s2.results.map(r => r.operation)));
  const s3 = await call(client, 'search_api', { query: 'test my assistant without a real call' });
  assert.ok(s3.results.slice(0, 5).some(r => r.operation.startsWith('eval.simulation')), JSON.stringify(s3.results.map(r => r.operation)));
});

await check('describe_api trims and expands unions', async () => {
  const d = await call(client, 'describe_api', { operation: 'assistant.update' });
  assert.ok(d.body.model.includes('oneOf'), d.body.model);
  assert.ok(JSON.stringify(d).length < 12000, `describe size ${JSON.stringify(d).length}`);
  const v = await call(client, 'describe_api', { operation: 'assistant.update', field: 'model', variant: 'openai' });
  assert.ok(v.body.temperature && v.body.maxTokens, Object.keys(v.body).join(','));
});

let rid;
await check('read omits detail (system prompt) but shows small settings; resultId follow-up returns it', async () => {
  const r = await call(client, 'read_vapi', { operation: 'assistant.get', params: { id: assistantId } });
  rid = r.resultId;
  assert.equal(r.data.model.temperature, 0.3);
  assert.equal(r.data.model.maxTokens, 250);
  assert.equal(r.data.model.messages, undefined);
  const om = r.omitted.find(o => o.field === 'model.messages');
  assert.ok(om && om.bytes > 7000, JSON.stringify(r.omitted));
  const before = mock.log.length;
  const f = await call(client, 'read_vapi', { resultId: rid, field: 'model.messages[role=system].content' });
  assert.match(f.value, /NONCE-7731/);
  assert.equal(mock.log.length, before, 'follow-up must be served from cache');
});

await check('include returns the prompt on the first read; select projects', async () => {
  const r = await call(client, 'read_vapi', { operation: 'GET /assistant/' + assistantId, include: ['model.messages'] });
  assert.match(r.data.model.messages[0].content, /NONCE-7731/);
  const s = await call(client, 'read_vapi', { resultId: r.resultId, select: 'model.{t:temperature,m:maxTokens}' });
  assert.deepEqual(s.value, { t: 0.3, m: 250 });
});

await check('list pagination by size with count and cursor; grep finds refunds', async () => {
  const l = await call(client, 'read_vapi', { operation: 'call.list' });
  assert.match(l.shown, /^1–\d+ of 45$/);
  assert.ok(l.cursor);
  const l2 = await call(client, 'read_vapi', { cursor: l.cursor });
  assert.ok(l2.items[0].index > 0);
  const g = await call(client, 'read_vapi', { operation: 'call.list', params: { limit: 40 }, grep: 'refund' });
  assert.match(g.shown, /of 5 matching items \(searched 40\)/, g.shown);
});

await check('secrets are redacted', async () => {
  const t = await call(client, 'read_vapi', { operation: 'tool.list' });
  const r = await call(client, 'read_vapi', { resultId: t.resultId, field: '[0]' });
  assert.equal(r.value.headers.Authorization, '[REDACTED]');
  assert.equal(r.value.messages[0].content, 'Let me look that up.');
  assert.ok(!JSON.stringify(r).includes(mock.token));
});

await check('merge-safe PATCH preserves siblings (temperature, toolIds, prompt)', async () => {
  const w = await call(client, 'write_vapi', { operation: 'assistant.update', params: { id: assistantId }, body: { model: { maxTokens: 500, reasoningEffort: 'low' } } });
  assert.equal(w.ok, true, JSON.stringify(w));
  const a = mock.collections['/assistant'].find(x => x.id === assistantId);
  assert.equal(a.model.maxTokens, 500);
  assert.equal(a.model.temperature, 0.3);
  assert.deepEqual(a.model.toolIds, ['tool-a']);
  assert.match(a.model.messages[0].content, /NONCE-7731/);
  const patch = mock.log.filter(x => x.method === 'PATCH').at(-1);
  assert.deepEqual(Object.keys(patch.body), ['model']);
});

await check('text edit appends to the prompt without resending it; explicit null clears a field', async () => {
  const before = mock.collections['/assistant'].find(x => x.id === assistantId).model.messages[0].content;
  const w = await call(client, 'write_vapi', { operation: 'assistant.update', params: { id: assistantId },
    body: { endCallMessage: null },
    edits: [{ op: 'append', field: 'model.messages[role=system].content', text: 'Line one.\nLine two.' }, { op: 'replace', field: 'model.messages[role=system].content', find: 'Wellness Partners', text: 'Wellness Group' }] });
  assert.equal(w.ok, true, JSON.stringify(w));
  const a = mock.collections['/assistant'].find(x => x.id === assistantId);
  assert.equal(a.model.messages[0].content, before.replace('Wellness Partners', 'Wellness Group') + '\nLine one.\nLine two.');
  assert.equal('endCallMessage' in a, false);
  assert.equal(a.model.temperature, 0.3);
});

await check('provider switch drops only settings the new provider rejects', async () => {
  const w = await call(client, 'write_vapi', { operation: 'assistant.update', params: { id: assistantId }, body: { model: { provider: 'anthropic', model: 'claude-sonnet-4-5' } }, dryRun: true });
  assert.ok(w.notes?.[0]?.includes('provider changed openai → anthropic'), JSON.stringify(w.notes));
  assert.equal(w.body.model.temperature, 0.3);
});

await check('array edits: attach a tool keeping existing ones', async () => {
  await call(client, 'write_vapi', { operation: 'assistant.update', params: { id: assistantId }, edits: [{ op: 'add', field: 'model.toolIds', value: 'tool-b' }] });
  assert.deepEqual(mock.collections['/assistant'].find(x => x.id === assistantId).model.toolIds, ['tool-a', 'tool-b']);
});

await check('squad member override edit without resending members', async () => {
  const squad = mock.collections['/squad'][0];
  await call(client, 'write_vapi', { operation: 'squad.update', params: { id: squad.id }, edits: [{ op: 'set', field: 'members[0].assistantOverrides.model.model', value: 'gpt-6.1-terra' }] });
  const s = mock.collections['/squad'][0];
  assert.equal(s.members[0].assistantOverrides.model.model, 'gpt-6.1-terra');
  assert.equal(s.members[0].assistantOverrides.model.temperature, 0.1);
});

await check('duplicate with bodyFrom copies every model setting', async () => {
  const r = await call(client, 'read_vapi', { operation: 'assistant.get', params: { id: assistantId } });
  const w = await call(client, 'write_vapi', { operation: 'assistant.create', bodyFrom: { resultId: r.resultId }, body: { name: 'Riley copy' } });
  assert.equal(w.ok, true, JSON.stringify(w));
  const post = mock.log.filter(x => x.method === 'POST' && x.path === '/assistant').at(-1);
  assert.equal(post.body.id, undefined);
  assert.equal(post.body.model.maxTokens, 500);
  assert.equal(post.body.name, 'Riley copy');
});

await check('delete is refused without confirmation, runs with the token', async () => {
  const victim = mock.collections['/assistant'].find(x => x.name === 'test-a');
  const n = mock.log.filter(x => x.method === 'DELETE').length;
  const c = await call(client, 'write_vapi', { operation: 'assistant.delete', params: { id: victim.id } });
  assert.equal(c.status, 'confirmation_required');
  assert.equal(c.target.name, 'test-a');
  assert.equal(mock.log.filter(x => x.method === 'DELETE').length, n);
  const bad = await call(client, 'write_vapi', { operation: 'assistant.delete', params: { id: victim.id }, confirm: 'wrong' });
  assert.equal(bad.status, 'confirmation_required');
  const ok = await call(client, 'write_vapi', { operation: 'assistant.delete', params: { id: victim.id }, confirm: c.confirm });
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.ok(!mock.collections['/assistant'].some(x => x.id === victim.id));
});

await check('a confirmed call cannot be placed twice', async () => {
  const args = { operation: 'call.create', body: { assistantId, customer: { number: '+15551234567' }, phoneNumberId: 'pn-1' } };
  const c = await call(client, 'write_vapi', args);
  assert.equal(c.status, 'confirmation_required');
  const ok = await call(client, 'write_vapi', { ...args, confirm: c.confirm });
  assert.equal(ok.ok, true);
  const again = await call(client, 'write_vapi', { ...args, confirm: c.confirm });
  assert.equal(again._isError, true);
  assert.equal(again.error.code, 'DUPLICATE_SPEND');
  assert.equal(mock.log.filter(x => x.method === 'POST' && x.path === '/call').length, 1);
});

await check('API 400 detail passes through in the error contract', async () => {
  const e = await call(client, 'write_vapi', { operation: 'assistant.create', body: { name: 'x', voice: { provider: 'nope', voiceId: 'y' } } });
  assert.equal(e._isError, true);
  assert.equal(e.error.status, 400);
  assert.match(e.error.message, /voice.provider must be one of/);
});

await check('resultId re-fetches after cache invalidation', async () => {
  const before = mock.log.length;
  const f = await call(client, 'read_vapi', { resultId: rid, field: 'model.maxTokens' });
  assert.equal(f.value, 500, 'writes invalidate the cache so the follow-up sees fresh data');
  assert.equal(mock.log.length, before + 1);
});

await check('simulation list (paginated envelope) reads', async () => {
  const r = await call(client, 'read_vapi', { operation: 'eval.simulation.personality.list' });
  assert.match(r.shown, /of 0$/);
});

// ---------- docs and skills (read_vapi mode), against a local stub of the knowledge mirror ----------

await check('docs and skills: without KNOWLEDGE_MIRROR_URL, a clear error and no request', async () => {
  const before = mock.log.length;
  for (const args of [{ mode: 'search_docs', query: 'transfers' }, { mode: 'load_skill', name: 'simulations' }]) {
    const r = await call(client, 'read_vapi', args);
    assert.equal(r._isError, true);
    assert.equal(r.error.code, 'KNOWLEDGE_UNAVAILABLE');
    assert.match(r.error.message, /Knowledge sources unavailable/);
  }
  assert.equal(mock.log.length, before);
});

await client.close();

const mirror = await startKnowledgeMirror();
const kc = await connect({ KNOWLEDGE_MIRROR_URL: mirror.url });
const docsCount = name => mirror.docsCalls.filter(c => c.name === name).length;

await check('docs: read_vapi advertises the knowledge modes', async () => {
  const rv = (await kc.listTools()).tools.find(t => t.name === 'read_vapi');
  assert.deepEqual(rv.inputSchema.properties.mode.enum, ['search_docs', 'keyword_search', 'fetch_page', 'ask_docs', 'search_skills', 'load_skill']);
});

await check('docs: search_docs and keyword_search go through the mirror and keep only docs.vapi.ai hits', async () => {
  const s = await call(kc, 'read_vapi', { mode: 'search_docs', query: 'How do warm transfers work?' });
  assert.equal(s.status, 'found');
  assert.ok(s.resultId);
  assert.deepEqual(s.results.map(r => r.url), [`${PAGE}#settings`]);
  const k = await call(kc, 'read_vapi', { mode: 'keyword_search', query: 'transferPlan', additionalQueries: ['warm transfer'], includeExcerpts: true, topK: 1 });
  assert.deepEqual(k.results.map(r => r.url), [PAGE]);
  assert.deepEqual(mirror.docsCalls.slice(-2), [
    { name: 'searchDocs', arguments: { query: 'How do warm transfers work?', topK: 8 } },
    { name: 'keywordSearch', arguments: { query: 'transferPlan', topK: 1, additionalQueries: ['warm transfer'], includeExcerpts: true } },
  ]);
  assert.ok(mirror.log.every(x => x.path.startsWith('/docs.vapi.ai/') && !x.authorization), JSON.stringify(mirror.log));
});

await check('docs: fetch_page returns 8,000-character chunks; the cursor continues from cache without splitting a character', async () => {
  const first = await call(kc, 'read_vapi', { mode: 'fetch_page', url: LONG_PAGE });
  assert.equal(first.sourceUrl, LONG_PAGE);
  assert.equal(first.markdown.length, 7_999);
  assert.equal(first.chars, `0–7999 of ${LONG_MARKDOWN.length}`);
  const n = docsCount('fetchPage');
  const second = await call(kc, 'read_vapi', { cursor: first.cursor });
  assert.equal(second.cursor, undefined);
  assert.equal(first.markdown + second.markdown, LONG_MARKDOWN);
  assert.equal(docsCount('fetchPage'), n, 'continuation must come from the result cache');
  const g = await call(kc, 'read_vapi', { resultId: first.resultId, grep: '📞' });
  assert.ok(g.matches.length, JSON.stringify(g));
});

await check('docs: a missing page is no_evidence, a non-docs URL is refused before any request', async () => {
  const miss = await call(kc, 'read_vapi', { mode: 'fetch_page', url: 'https://docs.vapi.ai/deliberately-missing' });
  assert.equal(miss._isError, false);
  assert.equal(miss.status, 'no_evidence');
  assert.match(miss.recovery, /search_docs/);
  const n = mirror.log.length;
  const bad = await call(kc, 'read_vapi', { mode: 'fetch_page', url: 'https://example.com/page' });
  assert.equal(bad.error.code, 'INVALID_ARGUMENTS');
  assert.equal(mirror.log.length, n);
});

await check('docs: ask_docs bounds the answer at 16,000 characters and keeps footnote citations', async () => {
  const a = await call(kc, 'read_vapi', { mode: 'ask_docs', query: 'Describe transfers' });
  assert.equal(a.status, 'found');
  assert.deepEqual(a.sourceUrls, [PAGE]);
  assert.equal(a.truncated, true);
  assert.ok(a.answer.length <= 16_000 && a.answer.startsWith('Use the transfer guide.[^1]') && a.answer.endsWith(`[^1]: ${PAGE}`));
  const full = await call(kc, 'read_vapi', { resultId: a.resultId, field: 'answer' });
  assert.equal(full.value, LONG_ANSWER);
  const none = await call(kc, 'read_vapi', { mode: 'ask_docs', query: 'unsourced' });
  assert.equal(none.status, 'no_evidence');
});

await check('docs: upstream and transport failures use the error contract without echoing diagnostics', async () => {
  const up = await call(kc, 'read_vapi', { mode: 'search_docs', query: 'explode' });
  assert.equal(up._isError, true);
  assert.equal(up.error.source, 'knowledge');
  assert.equal(up.error.code, 'DOCS_UPSTREAM_ERROR');
  mirror.state.docsHttpError = true;
  const down = await call(kc, 'read_vapi', { mode: 'search_docs', query: 'transfers' });
  mirror.state.docsHttpError = false;
  assert.equal(down.error.code, 'DOCS_REQUEST_FAILED');
  assert.match(down.error.hint, /keyword_search/);
  assert.ok(!JSON.stringify(down).includes('db-7'));
  const empty = await call(kc, 'read_vapi', { mode: 'search_docs', query: 'nothing' });
  assert.equal(empty.status, 'no_evidence');
});

await check('skills: search then load, one pinned snapshot, misses are no_evidence', async () => {
  const s = await call(kc, 'read_vapi', { mode: 'search_skills', query: 'simulation criteria' });
  assert.equal(s.status, 'found');
  assert.equal(s.revision, REVISION);
  assert.equal(s.skills[0].name, 'simulations');
  assert.equal(s.skills[0].sourceUrl, `https://github.com/VapiAI/skills/blob/${REVISION}/simulations/SKILL.md`);
  const l = await call(kc, 'read_vapi', { mode: 'load_skill', name: 'simulations' });
  assert.equal(l.content, SKILL_CONTENT);
  assert.deepEqual(l.files, ['SKILL.md', 'references/criteria.md', 'references/moved.md']);
  const f = await call(kc, 'read_vapi', { mode: 'load_skill', name: 'simulations', path: 'references/criteria.md' });
  assert.match(f.content, /yes\/no question/);
  assert.equal(mirror.log.filter(x => x.path.endsWith('/commits/main')).length, 1, 'snapshot is reused');
  const paths = mirror.log.filter(x => !x.path.startsWith('/docs.vapi.ai/')).map(x => x.path);
  assert.ok(paths.every(p => p.startsWith('/api.github.com/repos/VapiAI/skills/') || p.startsWith(`/raw.githubusercontent.com/VapiAI/skills/${REVISION}/`)), paths.join(', '));
  const noSkill = await call(kc, 'read_vapi', { mode: 'load_skill', name: 'no-such-skill' });
  assert.equal(noSkill.status, 'no_evidence');
  assert.match(noSkill.recovery, /search_skills/);
  const noFile = await call(kc, 'read_vapi', { mode: 'load_skill', name: 'simulations', path: 'logo.png' });
  assert.equal(noFile.status, 'no_evidence');
});

await check('skills: a redirect is refused (never followed off the mirror)', async () => {
  const r = await call(kc, 'read_vapi', { mode: 'load_skill', name: 'simulations', path: 'references/moved.md' });
  assert.equal(r._isError, true);
  assert.equal(r.error.code, 'SKILLS_REQUEST_FAILED');
});

await check('knowledge modes validate their arguments like PR #84', async () => {
  const n = mirror.log.length;
  const missing = await call(kc, 'read_vapi', { mode: 'search_docs' });
  assert.match(missing.error.message, /query is required/);
  const extra = await call(kc, 'read_vapi', { mode: 'search_docs', query: 'x', operation: 'assistant.list', name: 'y' });
  assert.match(extra.error.message, /name is not used.*operation is not used/);
  const badName = await call(kc, 'read_vapi', { mode: 'load_skill', name: '../etc' });
  assert.equal(badName.error.code, 'INVALID_ARGUMENTS');
  assert.equal(mirror.log.length, n);
});

await check('API reads are unchanged with a mirror configured', async () => {
  const r = await call(kc, 'read_vapi', { operation: 'assistant.get', params: { id: assistantId } });
  assert.equal(r.data.model.maxTokens, 500);
  assert.ok(r.omitted.some(o => o.field === 'model.messages'));
});

await kc.close();
mirror.server.close();

await check('refuses a non-loopback KNOWLEDGE_MIRROR_URL', async () => {
  const { spawnSync } = await import('node:child_process');
  const r = spawnSync('node', [path.join(dir, 'dist/index.js')], { env: { PATH: process.env.PATH, VAPI_BASE_URL: mock.url, VAPI_TOKEN: 'x', KNOWLEDGE_MIRROR_URL: 'https://docs.vapi.ai' }, encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /KNOWLEDGE_MIRROR_URL must be a loopback/);
});

await check('read-only mode hides writes', async () => {
  const ro = await connect({ VAPI_MCP_READ_ONLY: 'true' });
  const t = await ro.listTools();
  assert.deepEqual(t.tools.map(x => x.name).sort(), ['describe_api', 'read_vapi', 'search_api']);
  const s = await call(ro, 'search_api', { query: 'delete assistant' });
  assert.ok(s.results.every(r => r.tool === 'read_vapi'));
  await ro.close();
});

await check('refuses a non-loopback base URL', async () => {
  const { spawnSync } = await import('node:child_process');
  const r = spawnSync('node', [path.join(dir, 'dist/index.js')], { env: { PATH: process.env.PATH, VAPI_BASE_URL: 'https://api.vapi.ai', VAPI_TOKEN: 'x' }, encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /loopback/);
});

mock.server.close();
for (const r of results) console.log(r.join('  '));
console.log(`\ntools/list: ${tools.tools.length} tools, ${Buffer.byteLength(toolsJson)} bytes (~${Math.round(toolsJson.length / 4)} tokens)`);
const failed = results.filter(r => r[0] === 'FAIL').length;
console.log(failed ? `${failed} FAILED` : 'all passed');
process.exit(failed ? 1 : 0);
