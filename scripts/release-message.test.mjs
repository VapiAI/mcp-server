import assert from 'node:assert/strict';
import test from 'node:test';
import { headerPattern } from '../release.config.mjs';

test('accepts conventional PR titles with optional issue, scope and breaking marker', () => {
  for (const title of ['fix: correct timing', 'docs(release): explain tags', '[AX-123] feat(tools)!: rename lookup']) {
    assert.match(title, headerPattern);
  }
});

test('rejects missing types and empty descriptions', () => {
  for (const title of ['AX-90 Expose phone number availability', 'Add a voice', 'fix: ']) {
    assert.doesNotMatch(title, headerPattern);
  }
});
