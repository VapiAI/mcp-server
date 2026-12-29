import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { binary } from './fixture.js';

const options = { encoding: 'utf8', timeout: 5_000 } as const;
const manifest = readFileSync(new URL('../Cargo.toml', import.meta.url), 'utf8');
const catalog = readFileSync(new URL('../operations.tsv', import.meta.url), 'utf8');
const cliVersion = catalog.match(/^# vapi (\S+) \|/)?.[1];

test('version works without CLI or server configuration', () => {
  const version = manifest.match(/^version = "([^"]+)"/m)?.[1];
  assert.ok(version);
  const result = spawnSync(binary, ['--version'], {
    ...options,
    env: { PATH: '', VAPI_MCP_READ_ONLY: 'invalid' },
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), `vapi-mcp ${version}`);
});

test('stable discovery leaves inclusive CLI discovery disabled', {
  skip: process.platform === 'win32' && 'Fixture uses a Unix executable script',
  timeout: 10_000,
}, async () => {
  assert.ok(cliVersion);
  const directory = mkdtempSync(join(tmpdir(), 'vapi-mcp-cli-discovery-'));
  const assistant = { operation: 'assistants.list', httpMethod: 'GET', path: '/assistant' };
  const alpha = { operation: 'tools.list', httpMethod: 'GET', path: '/tool' };
  const stablePaths = { '/assistant': { get: {} } };
  const inclusivePaths = { ...stablePaths, '/tool': { get: { 'x-fern-availability': 'alpha' } } };
  const client = new Client({ name: 'stable-discovery-fixture', version: '1' });
  try {
    writeFileSync(join(directory, 'vapi'), String.raw`#!/bin/sh
printf '%s\n' "$*" >> cli.log
case "$*" in
  --version) printf '%s\n' 'vapi ${cliVersion}' ;;
  --schema) printf '%s\n' '${JSON.stringify({ operations: [assistant] })}' ;;
  --spec) printf '%s\n' '${JSON.stringify({ paths: stablePaths })}' ;;
  '--alpha --schema') printf '%s\n' '${JSON.stringify({ operations: [assistant, alpha] })}' ;;
  '--alpha --spec') printf '%s\n' '${JSON.stringify({ paths: inclusivePaths })}' ;;
  *) exit 2 ;;
esac
`, { mode: 0o755 });
    await client.connect(new StdioClientTransport({
      command: binary,
      cwd: directory,
      env: { PATH: directory, VAPI_MCP_ALPHA: 'true', VAPI_MCP_ALPHA_OPERATIONS: 'tools.list' },
    }));
    const result = await client.callTool({ name: 'learn', arguments: { operation: 'catalog' } });
    assert.equal(result.isError, false);
    assert.match(JSON.stringify(result.structuredContent), /assistants\.list/);
    assert.doesNotMatch(JSON.stringify(result.structuredContent), /tools\.list/);
    const direct = await client.callTool({ name: 'read', arguments: { operation: 'tools.list' } });
    assert.equal(direct.isError, true);
    await assert.rejects(client.readResource({ uri: 'vapi://operations/tools.list' }));
    assert.equal(readFileSync(join(directory, 'cli.log'), 'utf8'), '--version\n--schema\n--spec\n');
  } finally {
    await client.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('startup rejects a missing or mismatched CLI before discovery', {
  skip: process.platform === 'win32' && 'Fixture uses a Unix executable script',
}, () => {
  assert.ok(cliVersion);
  const directory = mkdtempSync(join(tmpdir(), 'vapi-mcp-cli-version-'));
  const cli = join(directory, 'vapi');
  const discoveryMarker = join(directory, 'discovery');
  const isolatedOptions = { ...options, cwd: directory, env: { PATH: directory } };
  try {
    const missing = spawnSync(binary, [], isolatedOptions);
    assert.ifError(missing.error);
    assert.equal(missing.status, 1);
    assert.equal(missing.stdout, '');
    assert.ok(missing.stderr.includes(`Install @vapi-ai/cli@${cliVersion}`));

    writeFileSync(cli, '#!/bin/sh\nif [ "$1" = "--version" ]; then\n  printf "vapi 0.0.0\\n"\nelse\n  : > discovery\nfi\n', { mode: 0o755 });
    const mismatch = spawnSync(binary, [], isolatedOptions);
    assert.ifError(mismatch.error);
    assert.equal(mismatch.status, 1);
    assert.equal(mismatch.stdout, '');
    assert.ok(mismatch.stderr.includes('Incompatible CLI.'));
    assert.ok(mismatch.stderr.includes(`Install @vapi-ai/cli@${cliVersion}`));
    assert.equal(existsSync(discoveryMarker), false);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
