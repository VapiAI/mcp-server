import { execFileSync } from 'node:child_process';

// Allow a Linear issue before the Conventional Commit, e.g. [AX-123] feat(tools)!: rename lookup
export const headerPattern = /^(?:\[[A-Z][A-Z0-9]*-\d+\] )?([a-z]+)(?:\(([^()]+)\))?!?: (\S.*)$/;
const parserOpts = {
  headerPattern,
  breakingHeaderPattern: /^(?:\[[A-Z][A-Z0-9]*-\d+\] )?([a-z]+)(?:\(([^()]+)\))?!: (\S.*)$/,
  noteKeywords: ['BREAKING CHANGE', 'BREAKING-CHANGE'],
};

// These PRs passed CI before #111 introduced title checks. Their headers and
// breaking footers must still match. Remove after the first release past v0.5.1.
const legacyTitles = new Set([94, 116, 117]);

// Check the same unreleased messages the analyzer sees, including batched merges.
function checkReleaseMessage(commits, { number, title, body }) {
  const footers = (body ?? '').match(/^BREAKING[ -]CHANGE: .+$/gm) ?? [];
  const preserved = commits.some(({ message }) => {
    const [header, ...lines] = message.split(/\r?\n/);
    return (header === title || header === `${title} (#${number})`) &&
      footers.every(footer => lines.includes(footer));
  });
  if (!preserved || (!legacyTitles.has(number) && !headerPattern.test(title))) {
    throw new Error(`Missing conventional title or breaking footer for #${number}. See docs/releases.md.`);
  }
}

function mergedPulls(repository, hash) {
  return JSON.parse(execFileSync('gh', [
    'api', `repos/${repository}/commits/${hash}/pulls`,
  ], { encoding: 'utf8' }));
}

export function validateMerges(_, { commits, env }, getPulls = mergedPulls) {
  const merged = new Map();
  for (const commit of commits) {
    for (const pr of getPulls(env.GITHUB_REPOSITORY, commit.hash)) {
      if (!pr.merged_at || pr.base.ref !== 'main') continue;
      if (!merged.has(pr.number)) merged.set(pr.number, { pr, messages: [] });
      merged.get(pr.number).messages.push(commit);
    }
  }
  for (const { pr, messages } of merged.values()) {
    // A later correction must explicitly name the affected PR.
    const corrections = commits.filter(c => c.subject === `${pr.title} (#${pr.number})`);
    checkReleaseMessage([...messages, ...corrections], pr);
  }
  if (commits.length && !commits.some(c => headerPattern.test(c.subject))) {
    throw new Error('No conventional commit header found for this release.');
  }
}

export default {
  branches: ['main'],
  plugins: [
    { analyzeCommits: validateMerges },
    ['@semantic-release/commit-analyzer', {
      parserOpts,
      releaseRules: [
        // At 1.0, restore the standard major and feature bumps.
        { breaking: true, release: 'minor' },
        { type: '*', release: 'patch' },
      ],
    }],
    ['@semantic-release/release-notes-generator', { parserOpts }],
    '@semantic-release/npm',
    ['@semantic-release/github', {
      successCommentCondition: false,
      failCommentCondition: false,
      releasedLabels: false,
    }],
  ],
};
