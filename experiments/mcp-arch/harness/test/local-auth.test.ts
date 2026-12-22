import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createInterface} from 'node:readline';
import {test} from 'node:test';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {startFixture} from '../src/fixture/fixture.js';
import {EXPERIMENT_DIR} from '../src/runner/run.js';

test('Local login uses PKCE and stdio reads the CLI credential without VAPI_TOKEN', {timeout:20000}, async () => {
  const home = mkdtempSync(path.join(tmpdir(), 'vapi-mcp-auth-'));
  const fixture = await startFixture({seed: 1});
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
      command:path.resolve(EXPERIMENT_DIR,'../../v3/target/debug/vapi-mcp'),env,cwd:home
    }));
    const read = await client.callTool({name:'read',arguments:{operation:'assistants.list'}});
    assert.equal(read.isError,false,JSON.stringify(read));
    assert.equal(fixture.fixture.log[0]?.status,200);
  } finally {
    login.kill();
    await client.close();
    await fixture.close();
    rmSync(home,{recursive:true,force:true});
  }
});
