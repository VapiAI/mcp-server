#!/usr/bin/env node
// Builds v2-next: the v2 server as it would be with origin/main plus open PRs #71, #95 and #84
// (see source.json). The merged source lives in a separate detached git worktree, by default
// <repo>/../v2-next-candidate (override with V2_NEXT_TREE). This script:
//   1. creates that worktree at the pinned commit if it is missing, and refuses to build if it is at
//      another commit or its src/ or package files have local changes;
//   2. runs `npm ci` in that tree if it has no node_modules (the tree's own lockfile and versions);
//   3. transpiles the tree's src/ (excluding tests) file by file into dist/src, unmodified, with the
//      tree's own esbuild, and copies the JSON schema snapshots the server reads at runtime;
//   4. links candidates/v2-next/node_modules to the tree's node_modules so dist/ and server.mjs
//      resolve the tree's dependencies.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../../..');
const source = JSON.parse(readFileSync(path.join(here, 'source.json'), 'utf8'));
const tree = path.resolve(process.env.V2_NEXT_TREE ?? path.join(repoRoot, source.defaultTreeDir));
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

function fail(message) {
  console.error(`v2-next build: ${message}`);
  process.exit(1);
}

if (!existsSync(path.join(tree, 'package.json'))) {
  console.error(`v2-next build: creating detached worktree ${tree} at ${source.sha.slice(0, 8)}`);
  try {
    git(repoRoot, 'worktree', 'add', '--detach', tree, source.sha);
  } catch (error) {
    fail(`could not create the source worktree (commit ${source.sha} must exist in this repository): ${error.message}`);
  }
}
const head = git(tree, 'rev-parse', 'HEAD');
if (head !== source.sha) fail(`${tree} is at ${head}, expected ${source.sha} (source.json). Check out that commit or set V2_NEXT_TREE.`);
const dirty = git(tree, 'status', '--porcelain', '--', 'src', 'package.json', 'package-lock.json');
if (dirty) fail(`${tree} has local changes under src/ or package files:\n${dirty}`);

if (!existsSync(path.join(tree, 'node_modules'))) {
  console.error(`v2-next build: npm ci in ${tree}`);
  execFileSync('npm', ['ci', '--no-audit', '--no-fund', '--ignore-scripts'], { cwd: tree, stdio: ['ignore', 'inherit', 'inherit'] });
}
const { transform } = createRequire(path.join(tree, 'package.json'))('esbuild');

const link = path.join(here, 'node_modules');
if (existsSync(link) && !lstatSync(link).isSymbolicLink()) fail(`${link} exists and is not a link; remove it.`);
rmSync(link, { force: true });
symlinkSync(path.join(tree, 'node_modules'), link, 'dir');

const srcRoot = path.join(tree, 'src');
const outRoot = path.join(here, 'dist', 'src');
rmSync(path.join(here, 'dist'), { recursive: true, force: true });
const hash = createHash('sha256');
let files = 0;
const sources = [];

function walk(dir) {
  for (const name of readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    const rel = path.relative(srcRoot, full);
    if (statSync(full).isDirectory()) {
      if (['__tests__', 'evals', 'fixtures', 'mocks'].includes(name)) continue;
      walk(full);
      continue;
    }
    const out = path.join(outRoot, rel);
    mkdirSync(path.dirname(out), { recursive: true });
    if (name.endsWith('.json')) {
      copyFileSync(full, out);
      hash.update(rel).update(readFileSync(full));
      continue;
    }
    if (!name.endsWith('.ts') || name.endsWith('.d.ts') || /\.(test|mock)\.ts$/.test(name)) continue;
    const text = readFileSync(full, 'utf8');
    hash.update(rel).update(text);
    sources.push({ text, full, out: out.replace(/\.ts$/, '.js') });
  }
}

walk(srcRoot);
for (const { text, full, out } of sources) {
  const { code } = await transform(text, { loader: 'ts', format: 'esm', target: 'es2022', sourcefile: full });
  writeFileSync(out, code);
  files++;
}

// src/index.ts reads ../package.json for its version; give dist the tree's package version.
const pkg = JSON.parse(readFileSync(path.join(tree, 'package.json'), 'utf8'));
writeFileSync(path.join(here, 'dist', 'package.json'), JSON.stringify({ name: pkg.name, version: pkg.version, type: 'module' }, null, 2));

const info = {
  builtAt: new Date().toISOString(),
  files,
  srcSha256: hash.digest('hex'),
  gitSha: head,
  tree: git(tree, 'rev-parse', 'HEAD^{tree}'),
  base: source.base,
  merged: source.merged.map(({ pr, sha }) => ({ pr, sha })),
  sourceDir: tree,
  version: pkg.version,
};
writeFileSync(path.join(here, 'dist', 'build-info.json'), `${JSON.stringify(info, null, 2)}\n`);
console.error(`v2-next build: ${files} files from ${tree}/src → dist/src (src sha256 ${info.srcSha256.slice(0, 12)}, git ${head.slice(0, 8)}, PRs ${source.merged.map((m) => `#${m.pr}`).join(' ')})`);
