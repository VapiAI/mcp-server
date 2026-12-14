import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { bump, plan } from './plan.mjs';

for (const [message, early, stable] of [
  ['fix: repair validation', '0.5.1', '1.2.4'],
  ['feat(tools): add search', '0.5.1', '1.3.0'],
  ['docs: explain search', '0.5.1', '1.2.4'],
  ['chore!: drop Node 20', '0.6.0', '2.0.0'],
  ['fix: remove alias\n\nBREAKING CHANGE: use id', '0.6.0', '2.0.0'],
]) {
  test(message.split('\n')[0], async () => {
    assert.equal(await bump('0.5.0', [{ message }]), early);
    assert.equal(await bump('1.2.3', [{ message }]), stable);
  });
}

test('handoff, mixed commits, tag retry and following release', async t => {
  const root = process.cwd();
  const dir = mkdtempSync(join(tmpdir(), 'mcp-release-'));
  t.after(() => {
    process.chdir(root);
    rmSync(dir, { recursive: true });
  });
  for (const name of ['CHANGELOG.md', 'package.json', 'package-lock.json']) {
    copyFileSync(name, join(dir, name));
  }
  process.chdir(dir);
  const git = (...args) => execFileSync('git', args);
  const commit = message => git('commit', '-q', '--allow-empty', '-m', message);
  git('init', '-q');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.com');
  commit('baseline');
  await assert.rejects(plan(), /Missing v0.5.0/);
  git('tag', 'v0.5.0');
  assert.equal(await plan(), undefined);
  commit('[AX-103] feat(tools)!: rename lookup\n\nBREAKING CHANGE: use search instead');
  git('tag', 'v0.6.0-beta.1');
  commit('docs: clarify setup');
  const first = await plan();
  assert.equal(first.version, '0.6.0');
  assert.match(first.notes, /### Tool changes[\s\S]*Breaking.*rename lookup.*use search instead/);
  assert.match(first.notes, /### Package changes\n\n- clarify setup/);
  git('tag', 'v0.6.0');
  assert.deepEqual(await plan(), first);
  commit('fix: correct search');
  const next = await plan();
  assert.equal(next.version, '0.6.1');
  assert.ok(next.changelog.includes(first.changelog.slice(first.changelog.indexOf('## 0.6.0'))));
  assert.doesNotMatch(next.notes, /rename lookup/);
  execFileSync(process.execPath, [resolve(root, '.github/release/plan.mjs'), '--prepare'], {
    env: { ...process.env, GITHUB_OUTPUT: join(dir, 'output') },
  });
  const json = path => JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(json('package.json').version, next.version);
  assert.equal(json('package-lock.json').version, next.version);
  assert.equal(json('package-lock.json').packages[''].version, next.version);
  assert.equal(readFileSync('CHANGELOG.md', 'utf8'), next.changelog);
});
