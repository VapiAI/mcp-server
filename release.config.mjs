// Allow a Linear issue before the Conventional Commit, e.g. [AX-123] feat(tools)!: rename lookup
export const headerPattern = /^(?:\[[A-Z][A-Z0-9]*-\d+\] )?([a-z]+)(?:\(([^()]+)\))?!?: (\S.*)$/;
const parserOpts = {
  headerPattern,
  breakingHeaderPattern: /^(?:\[[A-Z][A-Z0-9]*-\d+\] )?([a-z]+)(?:\(([^()]+)\))?!: (\S.*)$/,
  noteKeywords: ['BREAKING CHANGE', 'BREAKING-CHANGE'],
};

export default {
  branches: ['main'],
  plugins: [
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
