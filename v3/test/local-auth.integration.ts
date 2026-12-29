import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createInterface} from 'node:readline';
import {test} from 'node:test';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {binary, startFixture} from './fixture.js';

test('Local login uses PKCE and stdio reads the CLI credential without VAPI_TOKEN', {timeout:20000}, async () => {
  const home = mkdtempSync(path.join(tmpdir(), 'vapi-mcp-auth-'));
  const fixture = await startFixture();
  const env = {HOME: home, PATH:process.env.PATH!, FERN_CLI_CREDENTIAL_STORE:'file',
    VAPI_BASE_URL:fixture.url, XDG_CONFIG_HOME:home, XDG_DATA_HOME:home};
  const client = new Client({name:'local-login',version:'1'});
  const login = spawn('vapi',['auth','login','--no-browser'],{env,cwd:home,timeout:10000});
  try {
    const exit = new Promise(resolve=>login.on('exit',resolve));
    let checked = false;
    for await (const line of createInterface({input:login.stderr})) {
      if (!line.includes('URL: ')) continue;
      const auth = new URL(line.split('URL: ')[1]!.trim());
      assert.equal(auth.origin,'https://auth.mcp.vapi.ai');
      assert.equal(auth.searchParams.get('code_challenge_method'),'S256');
      assert.equal(auth.searchParams.get('resource'),'https://api.vapi.ai');
      assert.ok(auth.searchParams.get('code_challenge'));
      assert.ok(auth.searchParams.get('state'));
      const callback = new URL(auth.searchParams.get('redirect_uri')!);
      assert.equal(callback.protocol,'http:');
      assert.ok(['localhost','127.0.0.1'].includes(callback.hostname));
      assert.ok(['8484','8485','8486'].includes(callback.port));
      // Only contact the loopback listener. A denied grant must never save a credential.
      callback.searchParams.set('error','access_denied');
      callback.searchParams.set('state',auth.searchParams.get('state')!);
      await (await fetch(callback,{redirect:'error'})).text();
      checked = true;
    }
    assert.equal(await exit,2);
    assert.ok(checked);
    // Stand in for the browser grant with this fixture's throwaway bearer.
    const saved = spawnSync('vapi',['auth','login','--with-token','--scheme','bearer'],
      {env,cwd:home,input:fixture.token+'\n',timeout:5000});
    assert.equal(saved.status,0);
    await client.connect(new StdioClientTransport({
      command:binary,env,cwd:home
    }));
    const read = await client.callTool({name:'read',arguments:{operation:'assistants.list'}});
    assert.equal(read.isError,false,JSON.stringify(read));
    assert.equal(fixture.log[0]?.status,200);
  } finally {
    login.kill();
    await client.close();
    await fixture.close();
    rmSync(home,{recursive:true,force:true});
  }
});

test('Explicit bearer isolates CLI dispatch from saved profiles', {timeout:20000}, async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'vapi-mcp-bearer-'));
  const explicit = await startFixture();
  const saved = await startFixture();
  const config = process.platform === 'darwin'
    ? path.join(directory, 'Library', 'Application Support', 'vapi')
    : path.join(directory, 'vapi');

  try {
    mkdirSync(config, {recursive:true});
    writeFileSync(path.join(config, 'profiles.toml'),
      `version = 1\nactive = "saved"\n[profiles.saved]\nbase_url = "${saved.url}"\n`);
    writeFileSync(path.join(config, 'auth-keyring.json'),
      JSON.stringify({'bearer#saved':saved.token}), {mode:0o600});
    writeFileSync(path.join(directory, '.env'),
      `HOME='${directory}'\nVAPI_PROFILE=saved\n`);
    explicit.publishAssistantVersion('v1');

    const blank = spawnSync(binary, [], {
      env:{PATH:process.env.PATH!, VAPI_TOKEN:'  ', VAPI_BASE_URL:explicit.url},
      cwd:directory, encoding:'utf8', timeout:5000,
    });
    assert.equal(blank.status, 1);
    assert.match(blank.stderr, /VAPI_TOKEN is blank/);

    for (const mode of ['explicit', 'saved']) {
      const client = new Client({name:`credential-${mode}`,version:'1'});
      const env = {PATH:process.env.PATH!, HOME:directory, USERPROFILE:directory, APPDATA:directory,
        XDG_CONFIG_HOME:directory, FERN_CLI_CREDENTIAL_STORE:'file',
        VAPI_BASE_URL:explicit.url, VAPI_PROFILE:'saved',
        ...(mode === 'explicit' ? {VAPI_TOKEN:explicit.token} : {})};
      try {
        await client.connect(new StdioClientTransport({command:binary, env, cwd:directory}));
        const reply = await client.callTool({name:'read',arguments:{operation:'assistants.list'}});
        assert.equal(reply.isError,false,JSON.stringify(reply));
        if (mode === 'explicit') {
          const preflight = await client.callTool({name:'act',arguments:{
            operation:'calls.create',body:{
              assistantId:explicit.assistant.id,phoneNumberId:randomUUID(),
              number:'+14155550166',callerName:'Local fixture',
            },
          }});
          assert.equal(preflight.isError,true);
          assert.match(JSON.stringify(preflight), /Explicit approval required/);
          assert.deepEqual(explicit.log.map(({method,path}) => [method,path]), [
            ['GET','/assistant'],
            ['GET',`/assistant/${explicit.assistant.id}`],
            ['GET',`/assistant/${explicit.assistant.id}/versions/v1`],
          ]);
          assert.equal(saved.log.length,0);
        } else {
          assert.equal(explicit.log.length,3);
          assert.deepEqual(saved.log.map(({path}) => path), ['/assistant']);
        }
      } finally { await client.close(); }
    }
  } finally {
    await Promise.all([explicit.close(), saved.close()]);
    rmSync(directory,{recursive:true,force:true});
  }
});
