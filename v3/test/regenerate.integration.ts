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
    copyFileSync(new URL('./fixtures/alpha-cli.sh', import.meta.url), join(directory, 'vapi'));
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
    assert.match(generated, /^widgets\.create\tPOST\t\/widgets\t[a-f0-9]+\talpha\treview$/m);
    const reviewed = generated.replace(/\treview$/gm, '\tblocked');
    writeFileSync(table, reviewed);
    const clean = run();
    assert.ifError(clean.error);
    assert.equal(clean.status, 0, clean.stderr);

    writeFileSync(table, reviewed.replace(/^(widgets\.list[^\n]+)\talpha\tblocked$/m, '$1\tread'));
    const changed = run('--update');
    assert.ifError(changed.error);
    assert.equal(changed.status, 1);
    assert.match(changed.stderr, /widgets\.list .*needs review, previously read/);
    assert.match(readFileSync(table, 'utf8'), /^widgets\.list\tGET\t\/widgets\t[a-f0-9]+\talpha\treview$/m);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
