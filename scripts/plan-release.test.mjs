import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./plan-release.mjs', import.meta.url));
function repository(t, version = '0.5.0') {
  const cwd = mkdtempSync(join(tmpdir(), 'release-plan-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
  const run = (...args) => execFileSync(process.execPath, [script, ...args], {
    cwd, encoding: 'utf8', stdio: 'pipe', env: { ...process.env, GITHUB_OUTPUT: join(cwd, '.git/output') },
  });
  const commit = message => git('commit', '-q', '--allow-empty', '-m', message);
  git('init', '-q');
  git('config', 'user.name', 'Release Test');
  git('config', 'user.email', 'release@example.com');
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ name: 'fixture', version }));
  writeFileSync(join(cwd, 'package-lock.json'), JSON.stringify({ version, packages: { '': { version } } }));
  writeFileSync(join(cwd, 'CHANGELOG.md'), '# Changelog\n\n## 0.5.0\n\n### Tool changes\n');
  git('add', '.');
  commit('Release baseline');
  git('tag', 'v0.5.0');
  if (version !== '0.5.0') git('tag', 'v' + version);
  return { run, git, commit, read: path => readFileSync(join(cwd, path), 'utf8') };
}

for (const [version, message, next] of [
  ['0.5.0', '[AX-92] feat: do something new', '0.5.1'],
  ['0.5.0', 'fix: accept empty filters', '0.5.1'],
  ['0.5.0', '[AX-92] fix(tools)!: use id in place of toolId', '0.6.0'],
  ['0.5.0', 'refactor(tools): rename parameter\n\nBREAKING CHANGE: Send id instead of toolId.', '0.6.0'],
  ['1.0.0', '[AX-92] feat(tools): add lookup', '1.1.0'],
  ['1.0.0', 'feat!: replace lookup with read', '2.0.0'],
]) {
  test(`${version} + ${message} => ${next}`, t => {
    const { run, git, commit, read } = repository(t, version);
    commit(message);
    const preview = run();
    assert.equal(preview.split('\n')[0], next);
    assert.equal(git('status', '--porcelain'), '');
    assert.equal(run('--write'), preview);
    assert.equal(run('--write'), preview);
    assert.equal(JSON.parse(read('package.json')).version, next);
    const lock = JSON.parse(read('package-lock.json'));
    assert.deepEqual([lock.version, lock.packages[''].version], [next, next]);
    if (message.includes('(tools)')) assert.match(read('CHANGELOG.md'), /### Tool changes\n\n- (?!None)/);
    if (message.includes('BREAKING CHANGE')) assert.match(preview, /Send id instead of toolId/);
    git('add', '.');
    commit('chore(release): update version and changelog');
    assert.match(run('--check-release'), /Validated version bump/);
    git('tag', 'v' + next);
    assert.match(run('--check-release'), /Validated version bump/);
    assert.match(run(), /No releasable changes/);
  });
}

test('handoff, no-release commits and stale release metadata', t => {
  const { run, git, commit } = repository(t);
  commit('[AX-92] docs: explain lookup');
  assert.match(run(), /No releasable changes/);
  git('tag', '-d', 'v0.5.0');
  commit('fix: correct lookup');
  assert.match(run(), /Waiting for the v0.5.0 handoff/);
  git('tag', 'v0.5.0', 'HEAD^');
  run('--write');
  commit('feat(tools): add search');
  git('add', '.');
  commit('chore(release): release stale proposal');
  assert.throws(() => run('--check-release'), /metadata is stale/);
});
