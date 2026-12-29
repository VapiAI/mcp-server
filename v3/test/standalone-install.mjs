import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const [serverArg, cliArg] = process.argv.slice(2);
assert.ok(serverArg && cliArg, 'Pass the installed vapi-mcp and vapi executable paths');
const server = resolve(serverArg);
const cli = resolve(cliArg);
const manifest = readFileSync(new URL('../Cargo.toml', import.meta.url), 'utf8');
const catalog = readFileSync(new URL('../operations.tsv', import.meta.url), 'utf8');
const version = manifest.match(/^version = "([^"]+)"/m)?.[1];
const cliVersion = catalog.match(/^# vapi (\S+) \|/)?.[1];
assert.ok(version && cliVersion, 'Expected the server version and reviewed CLI pin');

const cwd = mkdtempSync(join(tmpdir(), 'vapi-mcp-standalone-'));
const env = {
  PATH: [dirname(cli), dirname(process.execPath)].join(delimiter),
  HOME: cwd,
  XDG_CONFIG_HOME: cwd,
  USERPROFILE: cwd,
  APPDATA: cwd,
  LOCALAPPDATA: cwd,
  VAPI_BASE_URL: 'http://127.0.0.1:1',
};
if (process.platform === 'win32') env.SystemRoot = process.env.SystemRoot;

try {
  const options = { cwd, env, encoding: 'utf8', timeout: 15_000 };
  assert.equal(execFileSync(cli, ['--version'], options).trim(), `vapi ${cliVersion}`);
  assert.equal(execFileSync(server, ['--version'], options).trim(), `vapi-mcp ${version}`);

  const child = spawn(server, [], {
    cwd, env, stdio: ['pipe', 'pipe', 'inherit'], signal: AbortSignal.timeout(45_000),
  });
  let childError;
  child.on('error', error => { childError = error; });
  // The write callback reports any stdin error to the caller.
  child.stdin.on('error', () => {});
  const exited = new Promise(resolve => child.once('close', resolve));
  const reader = createInterface({ input: child.stdout });
  const lines = reader[Symbol.asyncIterator]();

  const send = message => new Promise((resolve, reject) => {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n',
      error => error ? reject(error) : resolve());
  });
  let nextId = 0;
  async function request(method, params) {
    const id = ++nextId;
    await send({ id, method, params });
    const { done, value } = await lines.next();
    assert.ifError(childError);
    assert.ok(!done, `Server exited before answering ${method}`);
    const reply = JSON.parse(value);
    assert.equal(reply.jsonrpc, '2.0');
    assert.equal(reply.id, id);
    assert.equal(reply.error, undefined, JSON.stringify(reply.error));
    return reply.result;
  }

  try {
    const initialized = await request('initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'standalone-install-smoke', version: '1' },
    });
    assert.equal(initialized.serverInfo.name, 'vapi-mcp');
    assert.equal(initialized.serverInfo.version, version);
    await send({ method: 'notifications/initialized' });
    const { tools } = await request('tools/list');
    assert.ok(tools.some(tool => tool.name === 'learn'));
    const result = await request('tools/call', {
      name: 'learn', arguments: { operation: 'catalog' },
    });
    assert.equal(result.isError ?? false, false);
    assert.match(JSON.stringify(result.structuredContent), /assistants\.list/);

    child.stdin.end();
    assert.equal(await exited, 0);
    console.log(`${process.platform}/${process.arch}: vapi-mcp ${version} initialized with vapi ${cliVersion} and served its catalog`);
  } finally {
    reader.close();
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exited;
  }
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
