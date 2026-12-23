import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { startFixture } from '../src/fixture/fixture.js';
import { startKnowledgeMirror } from '../src/knowledge/mirror.js';
import { EXPERIMENT_DIR } from '../src/runner/run.js';

test('Rust discovery, approval boundary, docs and skills', async () => {
  const fixture = await startFixture({seed:1});
  const mirror = await startKnowledgeMirror();
  const client = new Client({name:'rust-test',version:'1'});
  try {
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: ['launch.mjs'], cwd:path.join(EXPERIMENT_DIR,'candidates/rust'),
      env:{PATH:process.env.PATH!,HOME:process.env.HOME!,VAPI_BASE_URL:fixture.url,
           VAPI_TOKEN:fixture.token, KNOWLEDGE_MIRROR_URL:mirror.url},
    }));
    const call = (name:string, operation:string, params = {}) => client.callTool({name, arguments:{operation,params}});
    assert.deepEqual((await client.listTools()).tools.map(t=>t.name), ['read','write','act','learn']);
    for(const [tool,op] of [['act','calls.create'],['act','simulation-runs.create'],['read','calls.create'],['write','assistants.delete'],['write','simulation-runs.create'],['learn','ask_docs']] as const){
      assert.equal((await call(tool,op)).isError,true);
    }
    assert.equal(fixture.fixture.log.length,0);
    assert.doesNotMatch(JSON.stringify(await client.listTools()), /campaigns\./);
    assert.doesNotMatch(JSON.stringify(await call('learn','catalog')), /campaigns\./);
    for (const op of ['campaigns.list','campaigns.get-v2','campaigns.list-contacts-v2','campaigns.delete','campaigns.create']) {
      assert.equal((await call('learn','schema',{operation:op})).isError,true);
      for (const tool of ['read','write','act']) assert.equal((await call(tool,op)).isError,true);
    }
    assert.equal(fixture.fixture.log.length,0);
    const unsafeEdit = await client.callTool({name:'write',arguments:{operation:'assistants.update',
      params:{id:fixture.fixture.facts.ids.aNorthwind},body:{server:{headers:'[redacted]'}}}});
    assert.equal(unsafeEdit.isError,true);
    assert.equal(fixture.fixture.log.length,0);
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
  } finally {await client.close();await fixture.close();await mirror.close();}
});

import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';

test('Rust act submits one disclosed call only after client confirmation', async () => {
  const fixture = await startFixture({seed:1});
  const client = new Client({name:'approval-test',version:'1'},{capabilities:{elicitation:{form:{}}}});
  let approve = false;
  client.setRequestHandler(ElicitRequestSchema, async request => {
    assert.match(request.params.message,/14155550166/);
    return {action:'accept',content:{approve}};
  });
  try {
    await client.connect(new StdioClientTransport({
      command:process.execPath,args:['launch.mjs'],cwd:path.join(EXPERIMENT_DIR,'candidates/rust'),
      env:{PATH:process.env.PATH!,HOME:process.env.HOME!,VAPI_BASE_URL:fixture.url,VAPI_TOKEN:fixture.token}
    }));
    const ids = fixture.fixture.facts.ids;
    const body = {assistantId:ids.aOutbound,phoneNumberId:ids.pnOutbound,callerName:'Ava',number:'+14155550166'};
    const dial = (extra = {}) => client.callTool({name:'act',arguments:{operation:'calls.create',body:{...body,...extra}}});
    assert.equal((await dial()).isError,true);
    approve = true;
    assert.equal((await dial({assistantOverrides:{firstMessage:'bypass'}})).isError,true);
    assert.equal(fixture.fixture.log.length,0);
    const result = await dial();
    assert.equal(result.isError,false,JSON.stringify({result,log:fixture.fixture.log}));
    const posts = fixture.fixture.log.filter(r=>r.method==='POST');
    assert.equal(posts.length,1);
    const overrides = (posts[0]!.body as any).assistantOverrides;
    assert.match(overrides.firstMessage,/^This is an AI assistant calling on behalf of Ava\./);
    assert.equal(overrides.firstMessageInterruptionsEnabled,false);
    assert.equal(overrides.firstMessageMode,'assistant-speaks-first');
  } finally {await client.close();await fixture.close();}
});

test('Rust read-only mode rejects direct mutations and cached pages do not replay requests', async () => {
  const fixture = await startFixture({seed:1});
  const client = new Client({name:'read-only-test',version:'1'});
  try {
    await client.connect(new StdioClientTransport({
      command:process.execPath,args:['launch.mjs'],cwd:path.join(EXPERIMENT_DIR,'candidates/rust'),
      env:{PATH:process.env.PATH!,HOME:process.env.HOME!,VAPI_BASE_URL:fixture.url,VAPI_TOKEN:fixture.token,VAPI_MCP_READ_ONLY:'1'}
    }));
    assert.deepEqual((await client.listTools()).tools.map(t=>t.name),['read','learn']);
    const write = await client.callTool({name:'write',arguments:{operation:'assistants.create',body:{name:'blocked'}}});
    assert.equal(write.isError,true);
    const schema = await client.callTool({name:'learn',arguments:{operation:'schema',params:{component:'CreateAssistantDTO'}}});
    const id = (schema.structuredContent as {resultId?:string})?.resultId;
    assert.ok(id);
    const page = await client.callTool({name:'read',arguments:{operation:'result.page',params:{id},pointer:'/properties/firstMessage'}});
    assert.equal(page.isError,false);
    assert.ok(JSON.stringify(page.structuredContent).includes('string'));
    assert.equal(fixture.fixture.log.length,0);
  } finally {await client.close();await fixture.close();}
});

test('Rust lists preserve upstream defaults, explicit limits, page numbers and metadata', async () => {
  const fixture = await startFixture({seed: 1});
  const client = new Client({name:'page-test', version:'1'});
  try {
    await client.connect(new StdioClientTransport({
      command:process.execPath, args:['launch.mjs'], cwd:path.join(EXPERIMENT_DIR,'candidates/rust'),
      env:{PATH:process.env.PATH!,HOME:process.env.HOME!,VAPI_BASE_URL:fixture.url,VAPI_TOKEN:fixture.token}
    }));
    async function list(operation: string, params = {}) {
      const result = await client.callTool({name:'read', arguments:{operation,params}});
      assert.equal(result.isError,false,JSON.stringify(result));
      return (result.structuredContent as {data:any}).data;
    }
    const assistants = await list('assistants.list');
    assert.equal(assistants.length,fixture.fixture.initial.assistants.length);
    assert.ok(assistants.some((row: any) => row.name === 'Harbor Dental Receptionist'));
    assert.equal((await list('calls.list',{limit:40})).length,40);
    const page = await list('structured-outputs.list',{page:2,limit:1});
    assert.equal(page.results.length,1);
    assert.equal(page.metadata.currentPage,2);
    assert.equal(page.metadata.itemsPerPage,1);
    assert.equal(page.metadata.totalItems,fixture.fixture.initial.structuredOutputs.length);
    assert.deepEqual(fixture.fixture.log.map(r => r.query),[{}, {limit:'40'}, {page:'2',limit:'1'}]);
  } finally { await client.close(); await fixture.close(); }
});

test('Rust requires a message choice and supports exact prompt editing and pass-through', async () => {
  const fixture = await startFixture({seed:1});
  const client = new Client({name:'prompt-test', version:'1'});
  try {
    await client.connect(new StdioClientTransport({
      command:process.execPath, args:['launch.mjs'], cwd:path.join(EXPERIMENT_DIR,'candidates/rust'),
      env:{PATH:process.env.PATH!, HOME:process.env.HOME!, VAPI_BASE_URL:fixture.url, VAPI_TOKEN:fixture.token}
    }));
    const id = fixture.fixture.facts.ids.aHarbor;
    const {messages, ...settings} = fixture.fixture.initial.assistants.find(a => a.id === id)!.model;
    const write = (model:object, preserveMessages?:boolean, target = id) =>
      client.callTool({name:'write', arguments:{operation:'assistants.update', params:{id:target}, body:{model}, preserveMessages}});
    const missing = await write(settings);
    assert.equal(missing.isError, true);
    assert.match(JSON.stringify(missing.structuredContent), /preserveMessages/);
    assert.match(JSON.stringify(missing.structuredContent), /\/model\/messages/);
    assert.equal((await write({...settings,messages},true)).isError,true);
    assert.equal((await write({...settings,messages:{pointer:'/model/messages'}})).isError,true);
    assert.equal(fixture.fixture.log.length,0);
    assert.equal((await write(settings,true,'00000000-0000-4000-8000-000000000000')).isError,true);
    assert.deepEqual(fixture.fixture.log.map(r => r.method),['GET']);

    // Follow the exact retrieval instructions, including multi-chunk JSON.
    const edited = [...messages, {role:'user', content:'🎤'.repeat(2500)}];
    assert.equal((await write({...settings,messages:edited})).isError,false);
    let offset:number|null = 0;
    let json = '';
    do {
      const read = await client.callTool({name:'read',arguments:{
        operation:'assistants.get', params:{id}, pointer:'/model/messages', offset
      }});
      assert.equal(read.isError,false);
      const chunk = read.structuredContent as {data:string,nextOffset:number|null};
      json += chunk.data;
      offset = chunk.nextOffset;
    } while (offset !== null);
    assert.deepEqual(JSON.parse(json),edited);
    const kept = await write({...settings,maxTokens:750},true);
    assert.equal(kept.isError,false);
    assert.deepEqual(fixture.fixture.log.at(-1)?.body,{model:{...settings,maxTokens:750,messages:edited}});
    assert.ok(!JSON.stringify(kept).includes('🎤'));
  } finally { await client.close(); await fixture.close(); }
});
