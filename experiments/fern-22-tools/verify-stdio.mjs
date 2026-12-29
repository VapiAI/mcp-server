import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const token = 'synthetic-local-token';
const mock = spawn(process.execPath, ['snapshot/verify/mock-upstream.mjs', '0'], {
  env: { MOCK_TOKEN: token },
  stdio: ['ignore', 'pipe', 'inherit'],
});
const client = new Client({ name: 'local-fern-check', version: '1' });
try {
  const [line] = await Promise.race([
    once(mock.stdout, 'data'),
    once(mock, 'exit').then(() => { throw new Error('Fixture exited before listening'); }),
  ]);
  const seed = JSON.parse(line.toString());
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: ['mcpjam-candidate.mjs'],
    env: { VAPI_BASE_URL: seed.url, VAPI_TOKEN: token, PATH: process.env.PATH },
  }));
  const { tools } = await client.listTools();
  const names = tools.map(t => t.name).sort();
  console.log(names.join(', '));
  assert.equal(new Set(names).size, 22);
  const calls = JSON.parse(await readFile('snapshot/verify/calls-tuned.json', 'utf8'));
  for (const call of calls) {
    const args = JSON.stringify(call.arguments).replaceAll('$assistantId', seed.assistantId);
    const result = await client.callTool({ name: call.name, arguments: JSON.parse(args) });
    const text = result.content.map(c => c.text).join('\n');
    const missingText = args.includes('does-not-exist');
    assert.equal(Boolean(result.isError), missingText, call.name);
    if (missingText) assert.match(text, /No change written: .*does-not-exist/);
    if (call.name === 'assistants') assert.match(text, /read_fields/);
    if (call.name === 'read_fields') {
      const fields = JSON.parse(text);
      assert.equal(fields['model.maxTokens'], 400);
      assert.equal(fields['model.temperature'], 0.3);
    }
  }
  const requests = await (await fetch(seed.url + '/__log')).json();
  assert.deepEqual(requests.filter(r => r.method !== 'GET').map(r => r.method), ['PATCH', 'POST']);
  console.log('Passed', calls.length, 'fixture calls, including a rejected edit and a dry run.');
} finally {
  await client.close().finally(() => mock.kill());
}
