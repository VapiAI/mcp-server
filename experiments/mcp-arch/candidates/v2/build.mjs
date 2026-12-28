#!/usr/bin/env node
// Transpiles this repo's src/ (excluding tests) into candidates/v2/dist/src, file by file, with no
// bundling and no source changes, and copies the JSON schema snapshots the server reads at runtime.
// Imports of npm packages then resolve from candidates/v2/node_modules (versions pinned to the root
// package-lock.json), so the root checkout needs no install.
import { transform } from 'esbuild';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../../..');
const srcRoot = path.join(repoRoot, 'src');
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
    const source = readFileSync(full, 'utf8');
    hash.update(rel).update(source);
    sources.push({ source, full, out: out.replace(/\.ts$/, '.js') });
  }
}

walk(srcRoot);
for (const { source, full, out } of sources) {
  const { code } = await transform(source, { loader: 'ts', format: 'esm', target: 'es2022', sourcefile: full });
  writeFileSync(out, code);
  files++;
}

// src/index.ts reads ../package.json for its version; give dist the root package's version.
const rootPkg = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
writeFileSync(path.join(here, 'dist', 'package.json'), JSON.stringify({ name: rootPkg.name, version: rootPkg.version, type: 'module' }, null, 2));

let gitSha = null;
let gitDirty = null;
try {
  gitSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim();
  gitDirty = execFileSync('git', ['status', '--porcelain', '--', 'src'], { cwd: repoRoot, encoding: 'utf8' }).trim().length > 0;
} catch {
  /* not a git checkout */
}
const info = { builtAt: new Date().toISOString(), files, srcSha256: hash.digest('hex'), gitSha, srcDirty: gitDirty, version: rootPkg.version };
writeFileSync(path.join(here, 'dist', 'build-info.json'), `${JSON.stringify(info, null, 2)}\n`);
console.error(`v2 build: ${files} files from ${path.relative(process.cwd(), srcRoot) || srcRoot} → dist/src (src sha256 ${info.srcSha256.slice(0, 12)}, git ${gitSha?.slice(0, 8)}${gitDirty ? ' dirty' : ''})`);
