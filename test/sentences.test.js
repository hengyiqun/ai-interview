import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSentenceSplitter } from '../src/sentences.js';

const run = (deltas) => {
  const s = createSentenceSplitter();
  const out = deltas.flatMap((d) => s.push(d));
  return [...out, ...s.flush()];
};

test('emits each sentence as soon as it is complete', () => {
  const s = createSentenceSplitter();
  assert.deepEqual(s.push('Great answer'), []);
  assert.deepEqual(s.push('. Now, how'), ['Great answer.']);
  assert.deepEqual(s.push(' would you scale it? '), ['Now, how would you scale it?']);
  assert.deepEqual(s.flush(), []);
});

test('flush returns the unterminated tail', () => {
  assert.deepEqual(run(['One. Two', ' without end']), ['One.', 'Two without end']);
});

test('splits on ! ? and newlines, keeps decimals and inline dots', () => {
  assert.deepEqual(run(['Wow! Is it O(n)? Yes.\nNext: 3.5 ms, see node.js']), [
    'Wow!',
    'Is it O(n)?',
    'Yes.',
    'Next: 3.5 ms, see node.js',
  ]);
});

test('handles terminators split across deltas and closing quotes', () => {
  assert.deepEqual(run(['He said "done.', '" Then left.']), ['He said "done."', 'Then left.']);
});

test('drops fragments with no letters or digits', () => {
  assert.deepEqual(run(['Hi. ... ', '- ']), ['Hi.']);
});

test('does not split after common abbreviations, initials or list numbers', () => {
  assert.deepEqual(run(['Compare SQL vs. NoSQL, e.g. Postgres vs. Mongo. Mr. Smith agrees!']), [
    'Compare SQL vs. NoSQL, e.g. Postgres vs. Mongo.',
    'Mr. Smith agrees!',
  ]);
  assert.deepEqual(run(['Steps: 1. arrays 2. lists. Then J. R. R. Tolkien. Done.']), [
    'Steps: 1. arrays 2. lists.',
    'Then J. R. R. Tolkien.',
    'Done.',
  ]);
});

test('does not split when the next word starts lowercase', () => {
  assert.deepEqual(run(['It runs in approx. linear time. Next.']), ['It runs in approx. linear time.', 'Next.']);
});
