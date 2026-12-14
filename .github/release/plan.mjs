import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { analyzeCommits } from '@semantic-release/commit-analyzer';
import conventionalCommits from 'conventional-changelog-conventionalcommits';
import { CommitParser } from 'conventional-commits-parser';
import semver from 'semver';

const { parser } = await conventionalCommits();
const parse = message => new CommitParser(parser).parse(message);
const normalize = message => message.replace(/^\[[A-Z][A-Z0-9]*-\d+\] /, '');
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const baseline = 'v0.5.0';

export async function bump(version, commits) {
  if (!commits.length) return null;
  const early = semver.major(version) === 0;
  const type = await analyzeCommits({
    parserOpts: parser,
    releaseRules: [
      { breaking: true, release: early ? 'minor' : 'major' },
      { type: 'feat', release: early ? 'patch' : 'minor' },
      { type: '*', release: 'patch' },
    ],
  }, { commits, cwd: process.cwd(), logger: { log() {} } });
  // Legacy merge titles and reverts still ship on the next main push.
  return semver.inc(version, type || 'patch');
}

function changes(from, to) {
  return git('log', '--first-parent', '--format=%B%x00', from + '..' + to)
    .split('\0').filter(s => s.trim()).map(s => ({ message: normalize(s.trim()) }));
}

function notes(version, commits, handoff) {
  const tools = [];
  const other = [];
  for (const { message } of commits) {
    const { scope, subject, header, notes } = parse(message);
    const title = subject || header;
    const migration = notes.map(n => n.text).filter(text => text !== title).join(' ');
    const summary = notes.length ? '**Breaking** ' + title : title;
    (scope === 'tools' ? tools : other).push('- ' + summary + (migration ? ' — ' + migration : ''));
  }
  const lines = ['## ' + version, '', '### Tool changes', ''];
  if (handoff) tools.unshift(handoff);
  lines.push(...(tools.length ? tools : ['- None.']));
  if (other.length) lines.push('', '### Package changes', '', ...other);
  return lines.join('\n');
}

export async function plan() {
  const tags = git('tag', '--merged', 'HEAD', '--sort=version:refname')
    .split('\n').filter(tag => /^v\d+\.\d+\.\d+$/.test(tag) && semver.gte(tag, baseline));
  if (tags[0] !== baseline) throw new Error('Missing v0.5.0 release history');
  const latest = tags.at(-1);
  const retry = git('rev-parse', latest + '^{}') === git('rev-parse', 'HEAD');
  if (retry && latest === baseline) return;
  const previous = retry ? tags.at(-2) : latest;
  const version = await bump(previous.slice(1), changes(previous, 'HEAD'));
  if (!version) return;
  if (retry && latest !== 'v' + version) throw new Error('Existing tag disagrees with release plan');
  if (!retry) tags.push('v' + version);

  // Rebuild the packaged history without pushing generated files back to main.
  const source = readFileSync('CHANGELOG.md', 'utf8');
  const [intro, pending, history] = source.split(/^## Changes after 0\.5\.0 before automation\s+### Tool changes\s+|(?=^## 0\.5\.0\b)/m);
  if (!history) throw new Error('Missing changelog handoff');
  const entries = tags.slice(1).map((tag, i) =>
    notes(tag.slice(1), changes(tags[i], tag === tags.at(-1) ? 'HEAD' : tag), i === 0 && pending.trim())
  ).reverse();
  return { version, previous, notes: entries[0], changelog: intro + entries.join('\n\n') + '\n\n' + history };
}

if (import.meta.main) {
  if (process.argv[2] === '--check-title') {
    const { type, subject } = parse(normalize(process.env.PR_TITLE));
    if (!type || !subject?.trim()) throw new Error('Use a Conventional Commit title, e.g. fix(tools): handle missing IDs');
  } else {
    const release = await plan();
    if (!release && process.argv[2] === '--prepare') throw new Error('No release to prepare');
    if (release) {
      console.log(release.notes);
      if (process.argv[2] === '--prepare') {
        execFileSync('npm', ['version', release.version, '--no-git-tag-version', '--ignore-scripts']);
        writeFileSync('CHANGELOG.md', release.changelog);
        writeFileSync('release-notes.md', release.notes);
        appendFileSync(process.env.GITHUB_OUTPUT, 'version=' + release.version + '\nprevious=' + release.previous + '\n');
      }
    }
  }
}
