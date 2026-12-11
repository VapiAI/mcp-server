// Run from the repository root with full history and tags.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
const file = (ref, path) => git('show', `${ref}:${path}`);
const metadata = (ref) => JSON.parse(file(ref, 'package.json'));
const handoff = 'v0.5.0';

function nextVersion(tag, changes) {
  const [major, minor, patch] = tag.slice(1).split('.').map(Number);
  const breaking = changes.some(change => change.breaking);
  if (major > 0 && breaking) return `${major + 1}.0.0`;
  if (breaking || (major > 0 && changes.some(change => change.type === 'feat'))) {
    return `${major}.${minor + 1}.0`;
  }
  return `${major}.${minor}.${patch + 1}`;
}

function entry({ summary, migration, breaking }) {
  const label = breaking ? '**Breaking:** ' : '';
  const note = migration ? ' — ' + migration.replace(/\n\s*/g, ' ') : '';
  return `- ${label}${summary}${note}`;
}

function plan(ref, tags) {
  const pkg = metadata(ref);
  const tag = `v${pkg.version}`;
  if (!tags.includes(tag)) {
    console.log(`Waiting for the validated release tag ${tag}.`);
    return null;
  }
  // Include all changes since the last stable release when promoting a prerelease.
  const stableTag = tags.filter(t => /^v\d+\.\d+\.\d+$/.test(t)).at(-1);
  const commits = git('log', '--reverse', '--format=%B%x00', `${stableTag}..${ref}`).split('\0');
  const changes = [];
  for (const message of commits) {
    const [title, ...body] = message.trim().split('\n');
    const match = /^(?:\[[A-Z][A-Z0-9]*-\d+\] )?([a-z]+)(?:\(([^()]+)\))?(!)?: (.+)$/.exec(title);
    if (!match) continue;
    const [, type, scope, bang, summary] = match;
    // GitHub can append the PR number to the squash subject. The body carries trailers.
    const notes = body.join('\n');
    const migration = /^BREAKING[ -]CHANGE: (.+(?:\n(?![\w-]+: |\s*\n)[^\n]+)*)/m.exec(notes)?.[1].trim();

    if (!bang && !migration && !['feat', 'fix', 'perf'].includes(type)) continue;
    changes.push({ type, scope, summary, migration, breaking: Boolean(bang || migration) });
  }
  if (!changes.length) return null;
  const version = nextVersion(stableTag, changes);
  const changelog = file(ref, 'CHANGELOG.md');
  const start = changelog.search(/^## /m);
  if (start < 0) throw new Error('Expected a release heading in CHANGELOG.md.');
  const section = [`## ${version}`, '', '### Tool changes', ''];
  const tools = changes.filter(change => change.scope === 'tools');
  section.push(...(tools.length ? tools.map(entry) : ['- None.']), '');
  const other = changes.filter(change => change.scope !== 'tools');
  if (other.length) section.push('### Package changes', '', ...other.map(entry), '');
  const lock = JSON.parse(file(ref, 'package-lock.json'));
  if (lock.version !== pkg.version || lock.packages[''].version !== pkg.version) throw new Error('Inconsistent package-lock version.');
  pkg.version = version;
  lock.version = version;
  lock.packages[''].version = version;
  return {
    'package.json': JSON.stringify(pkg, null, 2) + '\n',
    'package-lock.json': JSON.stringify(lock, null, 2) + '\n',
    'CHANGELOG.md': changelog.slice(0, start) + section.join('\n') + '\n' + changelog.slice(start),
  };
}

const mode = process.argv[2] || '--dry-run';
if (!['--dry-run', '--write', '--check-release'].includes(mode)) throw new Error('Unknown option');
const base = mode === '--check-release' ? 'HEAD^1' : 'HEAD';
const tags = git('tag', '--sort=version:refname', '--merged', base).trim().split('\n');
if (!tags.includes(handoff)) {
  console.log('Waiting for the v0.5.0 handoff.');
} else if (mode === '--check-release') {
  const version = metadata('HEAD').version;
  if (metadata(base).version !== version) {
    if (/^\d+\.\d+\.\d+$/.test(version)) {
      const files = plan(base, tags);
      if (!files || Object.entries(files).some(([path, value]) => file('HEAD', path) !== value)) {
        throw new Error('Release metadata is stale. Regenerate against the release commit’s first parent.');
      }
    }
    if (process.env.GITHUB_OUTPUT) writeFileSync(process.env.GITHUB_OUTPUT, 'release=true\n', { flag: 'a' });
    console.log(`Validated version bump to ${version}.`);
  }
} else {
  const files = plan(base, tags);
  if (files) {
    console.log(files['CHANGELOG.md'].split(/^## /m)[1].trim());
    if (mode === '--write') for (const [path, value] of Object.entries(files)) writeFileSync(path, value);
  } else console.log('No releasable changes.');
}
