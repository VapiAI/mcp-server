import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { binary, startFixture } from './fixture.js';

test('Rust discovery, approval boundary, docs and skills', async () => {
  const fixture = await startFixture();
  const client = new Client({name:'rust-test',version:'1'});
  try {
    await client.connect(new StdioClientTransport({
      command:binary,
      env:{PATH:process.env.PATH!,HOME:process.env.HOME!,VAPI_BASE_URL:fixture.url,
           VAPI_TOKEN:fixture.token, KNOWLEDGE_MIRROR_URL:fixture.url},
    }));
    const [name, version] = execFileSync(binary, ['--version'], { encoding: 'utf8' }).trim().split(' ');
    assert.deepEqual(client.getServerVersion(), { name, version });
    const call = (name:string, operation:string, params = {}) => client.callTool({name, arguments:{operation,params}});
    assert.deepEqual((await client.listTools()).tools.map(t=>t.name), ['read','write','act','learn']);
    for(const [tool,op] of [['act','calls.create'],['act','simulation-runs.create'],['read','calls.create'],['write','assistants.delete'],['write','simulation-runs.create'],['learn','ask_docs']] as const){
      assert.equal((await call(tool,op)).isError,true);
    }
    assert.equal(fixture.log.length,0);
    assert.doesNotMatch(JSON.stringify(await client.listTools()), /campaigns\./);
    assert.doesNotMatch(JSON.stringify(await call('learn','catalog')), /campaigns\./);
    for (const op of ['campaigns.list','campaigns.get-v2','campaigns.list-contacts-v2','campaigns.delete','campaigns.create']) {
      assert.equal((await call('learn','schema',{operation:op})).isError,true);
      for (const tool of ['read','write','act']) assert.equal((await call(tool,op)).isError,true);
    }
    assert.equal(fixture.log.length,0);
    assert.equal((await client.listResources()).resources[0]?.uri,'vapi://catalog');
    assert.equal((await client.listResourceTemplates()).resourceTemplates.length,2);
    for (const [uri,op,params] of [
      ['vapi://catalog','catalog',{}],
      ['vapi://operations/assistants.update','schema',{operation:'assistants.update'}],
      ['vapi://schemas/Server','schema',{component:'Server'}],
    ] as const) {
      const resource = (await client.readResource({uri})).contents[0]!;
      assert.equal(resource.mimeType,'application/json');
      assert.ok('text' in resource); const value = JSON.parse(resource.text);
      assert.deepEqual(value.data,((await call('learn',op,params)).structuredContent as {data:unknown}).data);
    }
    await assert.rejects(client.readResource({uri:'vapi://operations/campaigns.list'}));
    const duration = await call('learn','schema',{operation:'assistants.update',field:'maxDurationSeconds'});
    assert.equal((duration.structuredContent as {data:{maximum:number}}).data.maximum,43200);
    assert.equal((await call('learn','schema',{operation:'tools.update',variant:'function'})).isError,false);
    assert.equal((await call('learn','schema',{component:'Server',field:'bogus'})).isError,true);
    assert.equal(fixture.log.length,0);
    const unsafeEdit = await client.callTool({name:'write',arguments:{operation:'assistants.update',
      params:{id:fixture.assistant.id},body:{server:{headers:'[redacted]'}}}});
    assert.equal(unsafeEdit.isError,true);
    assert.equal(fixture.log.length,0);
    for (const [body,hint] of [
      [{maxDurationSeconds:86400},'maxDurationSeconds must be at most 43200.'],
      [{endCallMessage:null},'endCallMessage requires a value of type string.'],
    ] as const) {
      const rejected = await client.callTool({name:'write',arguments:{operation:'assistants.update',
        params:{id:fixture.assistant.id},body}});
      assert.equal(rejected.isError,true);
      assert.equal((rejected.structuredContent as {error:string}).error,hint);
    }
    assert.equal(fixture.log.length,0);
    const missing = await call('read','assistants.get',{id:'00000000-0000-4000-8000-000000000000'});
    assert.equal(missing.isError,true);
    assert.deepEqual(missing.structuredContent,{
      code:'NOT_FOUND',status:404,outcome:'failed',error:'Verify the resource ID and active organization.'
    });
    for(const [op,params,match] of [
      ['schema',{operation:'assistants.create'},'firstMessage'],
      ['search_docs',{query:'voicemail'},'voicemail'],
      ['load_skill',{name:'create-squad'},'create-squad'],
    ] as const){
      const r = await call('learn',op,params);
      assert.equal(r.isError,false,JSON.stringify(r));
      assert.ok(JSON.stringify(r.structuredContent).includes(match), JSON.stringify(r.structuredContent).slice(0,500));
    }
  } finally {await client.close();await fixture.close();}
});

import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';

test('Rust act submits one disclosed call only after client confirmation', async () => {
  const fixture = await startFixture();
  const client = new Client({name:'approval-test',version:'1'},{capabilities:{elicitation:{form:{}}}});
  let approve = false;
  const prompts:string[] = [];
  client.setRequestHandler(ElicitRequestSchema, async request => {
    prompts.push(request.params.message);
    assert.match(request.params.message,/14155550166/);
    if (approve) {
      fixture.assistant.firstMessage = 'Changed while awaiting approval';
      fixture.publishAssistantVersion('v2', {
        model: {...fixture.assistant.model, tools:[{type:'voicemail', messages:[{type:'request-start', content:'Unreviewed voicemail'}]}]},
      });
    }
    return {action:'accept',content:{approve}};
  });
  try {
    await client.connect(new StdioClientTransport({
      command:binary,
      env:{PATH:process.env.PATH!,HOME:process.env.HOME!,VAPI_BASE_URL:fixture.url,VAPI_TOKEN:fixture.token}
    }));
    const numberId = '00000000-0000-4000-8000-000000000001';
    fixture.assistant.voicemailMessage = 'Please call back.';
    fixture.publishAssistantVersion('v1');
    const body = {assistantId:fixture.assistant.id,phoneNumberId:numberId,callerName:'Ava',number:'+14155550166'};
    const dial = (extra = {}) => client.callTool({name:'act',arguments:{operation:'calls.create',body:{...body,...extra}}});
    assert.equal((await dial()).isError,true);
    approve = true;
    assert.equal((await dial({assistantOverrides:{firstMessage:'bypass'}})).isError,true);
    assert.deepEqual(fixture.log.map(r=>r.path),[
      `/assistant/${fixture.assistant.id}`, `/assistant/${fixture.assistant.id}/versions/v1`,
    ]);
    assert.equal(prompts.length,1);
    assert.match(prompts[0],/AI assistant calling on behalf of Ava/);
    const result = await dial();
    assert.equal(result.isError,false,JSON.stringify({result,log:fixture.log}));
    const posts = fixture.log.filter(r=>r.method==='POST');
    assert.equal(posts.length,1);
    const {assistantVersion, assistantOverrides:overrides} = posts[0]!.body as {
      assistantVersion:string; assistantOverrides:{
        firstMessage:string; voicemailMessage:string; firstMessageInterruptionsEnabled:boolean; firstMessageMode:string;
      };
    };
    assert.equal(fixture.assistant.latestVersion,'v2');
    assert.equal(assistantVersion,'v1');
    assert.doesNotMatch(overrides.firstMessage,/Changed while awaiting approval/);
    assert.match(overrides.firstMessage,/^This is an AI assistant calling on behalf of Ava\./);
    assert.equal(overrides.voicemailMessage,'This is an AI assistant calling on behalf of Ava. Please call back.');
    assert.deepEqual(JSON.parse(prompts[1].split('Request: ')[1]).body, posts[0]!.body);
    assert.equal(overrides.firstMessageInterruptionsEnabled,false);
    assert.equal(overrides.firstMessageMode,'assistant-speaks-first');
  } finally {await client.close();await fixture.close();}
});

test('Rust act rejects invalid snapshots and unverified voicemail before approval', async (t) => {
  const fixture = await startFixture();
  const client = new Client({name:'voicemail-safety-test',version:'1'},{capabilities:{elicitation:{form:{}}}});
  let prompts = 0;
  client.setRequestHandler(ElicitRequestSchema, async () => {
    prompts++;
    return {action:'accept',content:{approve:true}};
  });
  try {
    await client.connect(new StdioClientTransport({
      command:binary,
      env:{PATH:process.env.PATH!,HOME:process.env.HOME!,VAPI_BASE_URL:fixture.url,VAPI_TOKEN:fixture.token},
    }));
    const dial = () => client.callTool({name:'act',arguments:{operation:'calls.create',body:{
      assistantId:fixture.assistant.id,phoneNumberId:'00000000-0000-4000-8000-000000000001',
      callerName:'Ava',number:'+14155550166',
    }}});
    await t.test('missing published version', async () => {
      const unpublished = await dial();
      assert.equal(unpublished.isError,true);
      assert.equal(prompts,0);
      assert.match(JSON.stringify(unpublished.structuredContent),/published assistant version/i);
      assert.deepEqual(fixture.log.map(r=>r.method),['GET']);
    });

    const invalidSnapshots = [
      ['wrong assistant', {assistantId: 'another-assistant'}],
      ['wrong organization', {orgId: 'another-org'}],
      ['wrong version', {version: 'v99'}],
      ['deleted version', {deletedAt: '2025-01-01T00:00:00Z'}],
    ] as const;
    for (const [name, snapshot] of invalidSnapshots) {
      await t.test(name, async () => {
        fixture.log.length = 0;
        fixture.publishAssistantVersion('v10', snapshot);
        const result = await dial();
        assert.equal(result.isError, true);
        assert.match(JSON.stringify(result.structuredContent), /mismatch or deleted/i);
        assert.equal(prompts, 0);
        assert.deepEqual(fixture.log.map(r => r.method), ['GET', 'GET']);
      });
    }

    const custom = {type:'voicemail', messages:[{type:'request-start', content:'Custom voicemail'}]};
    const model = fixture.assistant.model;
    const cases = [
      ['inline voicemail tool', {model:{...model, tools:[custom]}}],
      ['saved tool ID', {model:{...model, toolIds:[fixture.tool.id]}}],
      ['pinned tool reference', {model:{...model, toolRefs:[{toolId:fixture.tool.id, version:'v1'}]}}],
      ['remote tool', {model:{...model, tools:[{type:'mcp'}]}}],
      ['inline voicemail hook tool', {hooks:[{on:'call.ending', do:[{type:'tool', tool:custom}]}]}],
      ['referenced hook tool', {hooks:[{on:'call.ending', do:[{type:'tool', toolId:fixture.tool.id}]}]}],
    ] as const;
    for (const [index, [name, snapshot]] of cases.entries()) {
      await t.test(name, async () => {
        fixture.log.length = 0;
        const before = prompts;
        const version = `v${index + 1}`;
        fixture.publishAssistantVersion(version, snapshot);
        const rejected = await dial();
        assert.equal(rejected.isError,true,JSON.stringify(rejected));
        assert.equal(prompts,before);
        assert.match(JSON.stringify(rejected.structuredContent),/voicemail/i);
        assert.deepEqual(fixture.log.map(r=>[r.method, r.path]), [
          ['GET', `/assistant/${fixture.assistant.id}`],
          ['GET', `/assistant/${fixture.assistant.id}/versions/${version}`],
        ]);
      });
    }
  } finally {await client.close();await fixture.close();}
});

test('Rust read-only mode rejects direct mutations and cached pages do not replay requests', async () => {
  const fixture = await startFixture();
  const client = new Client({name:'read-only-test',version:'1'});
  try {
    await client.connect(new StdioClientTransport({
      command:binary,
      env:{PATH:process.env.PATH!,HOME:process.env.HOME!,VAPI_BASE_URL:fixture.url,VAPI_TOKEN:fixture.token,VAPI_MCP_READ_ONLY:'TRUE'}
    }));
    assert.deepEqual((await client.listTools()).tools.map(t=>t.name),['read','learn']);
    await assert.rejects(client.readResource({uri:'vapi://operations/assistants.update'}));
    const write = await client.callTool({name:'write',arguments:{operation:'assistants.create',body:{name:'blocked'}}});
    assert.equal(write.isError,true);
    const headers = await client.callTool({name:'learn', arguments:{operation:'schema',params:{component:'Server'},pointer:'/properties/headers'}});
    assert.equal(headers.isError,false);
    assert.equal(typeof (headers.structuredContent as any).data,'object');
    const schema = await client.callTool({name:'learn',arguments:{operation:'schema',params:{component:'CreateAssistantDTO'}}});
    const id = (schema.structuredContent as {resultId?:string})?.resultId;
    assert.ok(id);
    const page = await client.callTool({name:'read',arguments:{operation:'result.page',params:{id},pointer:'/properties/firstMessage'}});
    assert.equal(page.isError,false);
    assert.ok(JSON.stringify(page.structuredContent).includes('string'));
    assert.equal(fixture.log.length,0);
  } finally {await client.close();await fixture.close();}
});

test('Rust lists preserve upstream defaults, explicit limits, page numbers and metadata', async () => {
  const fixture = await startFixture();
  const client = new Client({name:'page-test', version:'1'});
  try {
    await client.connect(new StdioClientTransport({
      command:binary,
      env:{PATH:process.env.PATH!,HOME:process.env.HOME!,VAPI_BASE_URL:fixture.url,VAPI_TOKEN:fixture.token}
    }));
    async function list(operation: string, params = {}) {
      const result = await client.callTool({name:'read', arguments:{operation,params}});
      assert.equal(result.isError,false,JSON.stringify(result));
      return (result.structuredContent as {data:any}).data;
    }
    const assistants = await list('assistants.list');
    assert.equal(assistants.length,1);
    assert.ok(assistants.some((row: any) => row.name === 'Harbor Dental Receptionist'));
    const calls = await client.callTool({name:'read',arguments:{operation:'calls.list',params:{limit:40}}});
    const {data,resultId} = calls.structuredContent as {data:unknown[],resultId:string};
    assert.equal(data.length,40);
    const {searchTranscripts} = calls.structuredContent as {searchTranscripts:{operation:string,params:object}};
    assert.deepEqual(searchTranscripts,{operation:'result.search',
      params:{id:resultId,field:'/artifact/transcript',query:'<text>'}});
    const search = await client.callTool({name:'read',arguments:{...searchTranscripts,
      params:{...searchTranscripts.params,query:'ReFuNd'}}});
    const matches = search.structuredContent as {data:{id:string}[],missingOrNonText:number};
    assert.equal(matches.missingOrNonText,0);
    assert.deepEqual(matches.data.map(row=>row.id).sort(),fixture.calls.slice(0,40).filter(c=>c.artifact.transcript.includes("Refund")).map(c=>c.id).sort());
    assert.ok(!JSON.stringify(search).includes('transcript'));
    const page = await list('structured-outputs.list',{page:2,limit:1});
    assert.equal(page.results.length,1);
    assert.equal(page.metadata.currentPage,2);
    assert.equal(page.metadata.itemsPerPage,1);
    assert.equal(page.metadata.totalItems,3);
    assert.deepEqual(fixture.log.map(r => r.query),[{}, {limit:'40'}, {page:'2',limit:'1'}]);
  } finally { await client.close(); await fixture.close(); }
});

test('Rust requires a message choice and supports exact prompt editing and pass-through', async () => {
  const fixture = await startFixture();
  const client = new Client({name:'prompt-test', version:'1'});
  try {
    await client.connect(new StdioClientTransport({
      command:binary,
      env:{PATH:process.env.PATH!, HOME:process.env.HOME!, VAPI_BASE_URL:fixture.url, VAPI_TOKEN:fixture.token}
    }));
    const id = fixture.assistant.id;
    const {messages, ...settings} = fixture.assistant.model;
    const write = (model:object, preserveMessages?:boolean, target = id) =>
      client.callTool({name:'write', arguments:{operation:'assistants.update', params:{id:target}, body:{model}, preserveMessages}});
    const missing = await write(settings);
    assert.equal(missing.isError, true);
    assert.match(JSON.stringify(missing.structuredContent), /preserveMessages/);
    assert.match(JSON.stringify(missing.structuredContent), /\/model\/messages/);
    assert.equal((await write({...settings,messages},true)).isError,true);
    assert.equal((await write({...settings,messages:{pointer:'/model/messages'}})).isError,true);
    assert.equal(fixture.log.length,0);
    assert.equal((await write(settings,true,'00000000-0000-4000-8000-000000000000')).isError,true);
    assert.deepEqual(fixture.log.map(r => r.method),['GET']);

    const settingsRead = await client.callTool({name:'read',arguments:{
      operation:'assistants.get',params:{id},pointer:'/model'
    }});
    const settingsView = settingsRead.structuredContent as {data:object,resultId:string};
    assert.deepEqual(settingsView.data,{...settings,messages:{pointer:'/model/messages'}});
    assert.ok(settingsView.resultId);
    const savedPrompt = await client.callTool({name:'read',arguments:{
      operation:'result.page',params:{id:settingsView.resultId},pointer:'/model/messages',offset:0
    }});
    assert.ok((savedPrompt.structuredContent as {data:string}).data.startsWith('[{'));

    // Follow the exact retrieval instructions, including multi-chunk JSON.
    const edited = [...messages, {role:'user', content:'🎤'.repeat(2500)}];
    assert.equal((await write({...settings,messages:edited})).isError,false);
    let offset:number|null = 0;
    let json = '';
    let snapshot:string|undefined;
    const before = fixture.log.length;
    do {
      const read = await client.callTool({name:'read',arguments:{
        operation:snapshot ? 'result.page' : 'assistants.get', params:{id:snapshot ?? id}, pointer:'/model/messages', offset
      }});
      assert.equal(read.isError,false);
      const chunk = read.structuredContent as {data:string,nextOffset:number|null,resultId?:string};
      snapshot ??= chunk.resultId;
      json += chunk.data;
      offset = chunk.nextOffset;
    } while (offset !== null);
    assert.ok(snapshot);
    assert.equal(fixture.log.length,before+1);
    assert.deepEqual(JSON.parse(json),edited);
    const kept = await write({...settings,maxTokens:750},true);
    assert.equal(kept.isError,false);
    assert.deepEqual(fixture.log.at(-1)?.body,{model:{...settings,maxTokens:750,messages:edited}});
    assert.ok(!JSON.stringify(kept).includes('🎤'));
    const suffix = '\nOffer a callback.';
    const append = (extra = {}) => client.callTool({name:'write',arguments:{
      operation:'assistants.update',params:{id},edit:{appendSystemPrompt:suffix},...extra
    }});
    const start = fixture.log.length;
    for(const extra of [{body:{}},{preserveMessages:true},{edit:{functionDescription:'no'}},{edit:{appendSystemPrompt:' '}}]){
      assert.equal((await append(extra)).isError,true);
    }
    assert.equal(fixture.log.length,start);
    assert.equal((await append()).isError,false);
    assert.deepEqual(fixture.log.at(-1)?.body,{model:{...settings,maxTokens:750,
      messages:edited.map(m => m.role === 'system' ? {...m,content:m.content + suffix} : m)}});
    assert.equal((await append()).isError,true);
    assert.equal(fixture.log.length,start+3);
    const update = {maxTokens:400,reasoningEffort:'low'};
    for (const modelSettings of [{},{maxTokens:0},{...update,provider:'other'},{messages:[]}]){
      assert.equal((await append({edit:{modelSettings}})).isError,true);
    }
    assert.equal(fixture.log.length,start+3);
    const lastModel = fixture.log.at(-2)?.body as {model:object};
    assert.equal((await append({edit:{modelSettings:update}})).isError,false);
    assert.deepEqual(fixture.log.at(-1)?.body,{model:{...lastModel.model,...update}});
    const tool = fixture.tool;
    const description = 'Updated description';
    const changed = await client.callTool({name:'write',arguments:{
      operation:'tools.update',params:{id:tool.id},edit:{functionDescription:description}
    }});
    assert.equal(changed.isError,false);
    assert.deepEqual(fixture.log.at(-1)?.body,{function:{...tool.function,description}});
  } finally { await client.close(); await fixture.close(); }
});

// The pinned JS client only implements the earlier elicitation handshake.
test('Rust consumes a 2026 approval once and binds it to the final greeting', {timeout:15000}, async () => {
  const fixture = await startFixture();
  const child = spawn(binary,[],{
    env:{PATH:process.env.PATH,HOME:process.env.HOME,VAPI_BASE_URL:fixture.url,VAPI_TOKEN:fixture.token},
  });
  const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]();
  const numberId = '00000000-0000-4000-8000-000000000001';
  let id = 0;
  async function dial(requestState?:string) {
    const params = {
      _meta:{
        'io.modelcontextprotocol/protocolVersion':'2026-07-28',
        'io.modelcontextprotocol/clientInfo':{name:'test',version:'1'},
        'io.modelcontextprotocol/clientCapabilities':{elicitation:{form:{}}},
      },
      name:'act', arguments:{operation:'calls.create',body:{
        assistantId:fixture.assistant.id,phoneNumberId:numberId,callerName:'Ava',number:'+14155550166',
      }},
      requestState,inputResponses:requestState ? {approval:{action:'accept',content:{approve:true}}} : undefined,
    };
    child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:++id,method:'tools/call',params})+'\n');
    const reply = JSON.parse((await lines.next()).value);
    assert.equal(reply.error,undefined,JSON.stringify(reply.error));
    return reply.result;
  }
  try {
    fixture.publishAssistantVersion('v1');
    const first = await dial();
    assert.ok(first.requestState,JSON.stringify(first).slice(0,350));
    fixture.assistant.firstMessage='Changed since approval';
    fixture.publishAssistantVersion('v2');
    assert.equal((await dial(first.requestState)).isError,true);
    const next = await dial();
    assert.match(JSON.stringify(next.inputRequests),/Changed since approval/);
    assert.equal(fixture.log.filter(r=>r.method==='POST').length,0);
    assert.ok((await dial(next.requestState)).structuredContent?.data);
    assert.equal((await dial(next.requestState)).isError,true);
    const posts = fixture.log.filter(r=>r.method==='POST');
    assert.equal(posts.length,1);
    assert.equal((posts[0]!.body as {assistantVersion:string}).assistantVersion,'v2');
  } finally {child.kill(); await fixture.close();}
});

test('Cancelling an npm CLI write closes the native HTTP request', {
  timeout:15000, skip:process.platform === 'win32',
}, async () => {
  const api = createServer();
  const client = new Client({name:'cancel-test',version:'1'});
  api.listen(0,'127.0.0.1');
  try {
    await once(api,'listening');
    const address = api.address();
    assert.ok(address && typeof address !== 'string');
    await client.connect(new StdioClientTransport({
      command:binary,
      env:{PATH:process.env.PATH!,HOME:process.env.HOME!,VAPI_TOKEN:'fixture-only',
        VAPI_BASE_URL:'http://127.0.0.1:'+address.port},
    }));
    const abort = new AbortController();
    const incoming = once(api,'request',{signal:AbortSignal.timeout(5000)});
    const rejected = assert.rejects(client.callTool({name:'write',arguments:{
      operation:'assistants.create',body:{name:'cancel-test'},
    }},undefined,{signal:abort.signal}));
    const [request,response] = await incoming;
    request.resume();
    const closed = once(response,'close',{signal:AbortSignal.timeout(3000)});
    abort.abort();
    await Promise.all([rejected,closed]);
  } finally {
    api.closeAllConnections();
    api.close();
    await client.close();
  }
});
