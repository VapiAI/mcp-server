import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('regeneration uses inclusive discovery and reopens review when availability changes', {
  skip: process.platform === 'win32' && 'Fixture uses a Unix executable script',
}, () => {
  const directory = mkdtempSync(join(tmpdir(), 'vapi-mcp-regeneration-'));
  const generator = join(directory, 'regenerate.mjs');
  const table = join(directory, 'operations.tsv');
  try {
    copyFileSync(new URL('../regenerate.mjs', import.meta.url), generator);
    const executable = join(directory, 'vapi');
    copyFileSync(new URL('./fixtures/alpha-cli.sh', import.meta.url), executable);
    const run = (...args: string[]) => spawnSync(process.execPath, [generator, ...args], {
      cwd: directory, env: { PATH: directory }, encoding: 'utf8', timeout: 5_000,
    });
    writeFileSync(table, '# vapi 0.0.0-fixture | operation method path request-fingerprint policy\n');
    const initial = run('--update');
    assert.ifError(initial.error);
    assert.equal(initial.status, 1);
    assert.match(initial.stdout, /4 CLI operations, 4 unreviewed/);

    const generated = readFileSync(table, 'utf8');
    assert.match(generated, /^assistants\.list\tGET\t\/assistant\t[a-f0-9]+\treview$/m);
    assert.match(generated, /^widgets\.create\tPOST\t\/widgets\t[a-f0-9]+\talpha\tcreateFixtureWidget\treview$/m);
    const reviewed = generated.replace(/\treview$/gm, '\tblocked');
    writeFileSync(table, reviewed);
    const clean = run();
    assert.ifError(clean.error);
    assert.equal(clean.status, 0, clean.stderr);

    writeFileSync(table, reviewed
      .replace(/^(widgets\.list[^\n]+)\talpha\tlistFixtureWidgets\tblocked$/m, '$1\tread')
      .replace('\talpha\tcreateFixtureWidget\tblocked', '\talpha\tretiredWidgetId\twrite'));
    const changed = run('--update');
    assert.ifError(changed.error);
    assert.equal(changed.status, 1);
    assert.match(changed.stderr, /widgets\.list .*needs review, previously read/);
    assert.match(changed.stderr, /widgets\.create .*needs review, previously write/);
    assert.match(readFileSync(table, 'utf8'), /^widgets\.list\tGET\t\/widgets\t[a-f0-9]+\talpha\tlistFixtureWidgets\treview$/m);

    const fixture = readFileSync(executable, 'utf8');
    for (const invalid of ['', '"operationId":"",', '"operationId":"bad id",', '"operationId":"listFixtureWidgets",']) {
      writeFileSync(executable, fixture.replace('"operationId":"createFixtureWidget",', invalid));
      writeFileSync(table, reviewed);
      const rejected = run('--update');
      assert.ifError(rejected.error);
      assert.equal(rejected.status, 1);
      assert.match(rejected.stderr, /widgets\.create requires a valid, unique OpenAPI operationId/);
      assert.equal(readFileSync(table, 'utf8'), reviewed);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
