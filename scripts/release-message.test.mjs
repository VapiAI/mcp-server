import assert from 'node:assert/strict';
import test from 'node:test';
import { validateMerges } from '../release.config.mjs';

const title = '[AX-123] feat(tools)!: rename lookup';
const footer = 'BREAKING CHANGE: use search instead';
const pr = { number: 123, base: { ref: 'main' }, merged_at: 'today', title, body: footer };

function check(messages, pulls = () => [pr]) {
  const commits = messages.map((message, hash) => ({ hash, message, subject: message.split('\n')[0] }));
  validateMerges({}, { commits, env: {} }, (_, hash) => pulls(hash));
}

test('squash preserves the title, PR suffix and breaking footer', () => {
  check([title + ' (#123)\n\n' + footer]);
  assert.throws(() => check(['fix: original commit']), /#123/);
  assert.throws(() => check([title.replace('!', '') + '\n\n' + footer]), /#123/);
  assert.throws(() => check([title]), /#123/);
});

test('a merge or rebase needs a matching header, not just a title in the body', () => {
  const merge = 'Merge pull request #123\n\n' + title + '\n\n' + footer;
  assert.throws(() => check([merge, 'fix: something else']), /#123/);
  check([merge, title + '\n\n' + footer]);
  check(['update tests', title + '\n\n' + footer]);
});

test('another PR cannot mask a lost footer, but an explicit correction can', () => {
  const other = { ...pr, number: 456 };
  const pulls = hash => [hash === 0 ? pr : other];
  const messages = [title, title + '\n\n' + footer];
  assert.throws(() => check(messages, pulls), /#123/);
  check([...messages, title + ' (#123)\n\n' + footer], pulls);
});

test('empty history is a no-op and a nonconventional push fails visibly', () => {
  check([]);
  assert.throws(() => check(['original commit'], () => []), /No conventional/);
  check(['fix: handle missing IDs'], () => []);
});

test('only the three legacy PRs can retain nonconventional titles', () => {
  const legacy = { ...pr, title: 'Legacy title' };
  const messages = ['fix: publish changes', legacy.title + '\n\n' + footer];
  for (const number of [94, 116, 117]) {
    const pulls = () => [{ ...legacy, number }];
    check(messages, pulls);
    assert.throws(() => check([messages[0], legacy.title], pulls), /Missing/);
    assert.throws(() => check([messages[0]], pulls), /Missing/);
  }
  assert.throws(() => check(messages, () => [legacy]), /#123/);
});
