// Tests for clue tokens: the alphabet and length, same input same code,
// different runs different codes, decoys never matching, and forgiving checks.
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { createTokens, ALPHABET, TOKEN_LENGTH } = require('./tokens');

const tokens = createTokens('test-secret');
const CLUES = ['clue-a', 'clue-b', 'clue-c'];
const SHAPE = new RegExp(`^[${ALPHABET}]{${TOKEN_LENGTH}}$`);

test('token is deterministic', () => {
  assert.strictEqual(tokens.token('run-1', 'clue-a'), tokens.token('run-1', 'clue-a'));
  assert.strictEqual(
    createTokens('test-secret').token('run-1', 'clue-a'),
    tokens.token('run-1', 'clue-a'),
  );
});

test('token and decoy are 8 chars from the alphabet', () => {
  for (let i = 0; i < 200; i++) {
    assert.match(tokens.token(`run-${i}`, `clue-${i}`), SHAPE);
    assert.match(tokens.decoy(`run-${i}`, i), SHAPE);
  }
});

test('token differs per run and per clue', () => {
  const base = tokens.token('run-1', 'clue-a');
  assert.notStrictEqual(base, tokens.token('run-2', 'clue-a'));
  assert.notStrictEqual(base, tokens.token('run-1', 'clue-b'));
});

test('check returns the matching clueId', () => {
  for (const clueId of CLUES) {
    assert.strictEqual(tokens.check('run-1', tokens.token('run-1', clueId), CLUES), clueId);
  }
});

test('check returns null for unknown, other-run or malformed input', () => {
  assert.strictEqual(tokens.check('run-1', tokens.token('run-2', 'clue-a'), CLUES), null);
  assert.strictEqual(tokens.check('run-1', tokens.token('run-1', 'clue-z'), CLUES), null);
  assert.strictEqual(tokens.check('run-1', '', CLUES), null);
  assert.strictEqual(tokens.check('run-1', 'TOOLONGTOKEN', CLUES), null);
  assert.strictEqual(tokens.check('run-1', null, CLUES), null);
  assert.strictEqual(tokens.check('run-1', tokens.token('run-1', 'clue-a'), []), null);
});

test('a decoy never passes check', () => {
  for (let n = 0; n < 100; n++) {
    assert.strictEqual(tokens.check('run-1', tokens.decoy('run-1', n), CLUES), null);
  }
});

test('check is case-insensitive and trims whitespace', () => {
  const t = tokens.token('run-1', 'clue-b');
  assert.strictEqual(tokens.check('run-1', `  ${t.toLowerCase()}\n`, CLUES), 'clue-b');
});

test('a different secret does not validate', () => {
  const other = createTokens('other-secret');
  const t = tokens.token('run-1', 'clue-a');
  assert.notStrictEqual(other.token('run-1', 'clue-a'), t);
  assert.strictEqual(other.check('run-1', t, CLUES), null);
});

test('missing secret throws a clear error', () => {
  assert.throws(() => createTokens(undefined), /TOKEN_SECRET/);
  assert.throws(() => createTokens(''), /TOKEN_SECRET/);
});
