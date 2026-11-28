import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildScoringMessages, parseScorecard } from '../src/scorecard.js';
import { buildSystemPrompt, END_INSTRUCTION, KICKOFF_MESSAGE } from '../src/coach.js';

const topics = ['System Design', 'Graphs'];
const systemPrompt = buildSystemPrompt({ topics, level: 'mid' });
const session = (rest) => ({
  topics,
  level: 'mid',
  messages: [{ role: 'system', content: systemPrompt }, { role: 'user', content: KICKOFF_MESSAGE }, ...rest],
});

const valid = {
  rubric: [
    { name: 'Correctness', score: 4, note: 'Solid on hashing.' },
    { name: 'Depth', score: 3, note: 'Missed trade-offs.' },
    { name: 'Communication', score: 4, note: 'Clear.' },
    { name: 'Structure', score: 3, note: 'Jumped ahead.' },
  ],
  topics: [{ name: 'System Design', score: 3, note: 'Basic caching only.' }],
  focusAreas: ['Caching strategies', 'State complexity out loud'],
};
const withRubric = (scores) => ({
  ...valid,
  rubric: valid.rubric.map((r, i) => ({ ...r, score: scores[i] })),
});

test('buildScoringMessages returns null when the candidate never answered', () => {
  assert.equal(buildScoringMessages(session([{ role: 'assistant', content: 'Q1?' }])), null);
});

test('buildScoringMessages builds a clean labelled transcript', () => {
  const msgs = buildScoringMessages(
    session([
      { role: 'assistant', content: 'Q1?' },
      { role: 'user', content: 'A1' },
      { role: 'assistant', content: 'Q2?' },
      { role: 'user', content: END_INSTRUCTION },
    ]),
  );
  assert.equal(msgs.length, 2);
  assert.equal(msgs[0].role, 'system');
  assert.match(msgs[0].content, /System Design/);
  assert.match(msgs[1].content, /Interviewer: Q1\?/);
  assert.match(msgs[1].content, /Candidate: A1/);
  assert.ok(!msgs[1].content.includes(KICKOFF_MESSAGE));
  assert.ok(!msgs[1].content.includes(END_INSTRUCTION));
  assert.ok(msgs.every((m) => !m.content.includes(systemPrompt)));
});

test('parseScorecard returns canonical rubric order and overall mean', () => {
  const shuffled = { ...valid, rubric: [...valid.rubric].reverse() };
  const card = parseScorecard(JSON.stringify(shuffled), topics);
  assert.deepEqual(
    card.rubric.map((r) => r.name),
    ['Correctness', 'Depth', 'Communication', 'Structure'],
  );
  assert.equal(card.overall, 3.5);
  assert.deepEqual(card.focusAreas, valid.focusAreas);
});

test('parseScorecard handles fenced JSON with surrounding prose', () => {
  const wrapped = 'Here is the scorecard:\n```json\n' + JSON.stringify(valid) + '\n```\nGood luck!';
  assert.deepEqual(parseScorecard(wrapped, topics), parseScorecard(JSON.stringify(valid), topics));
});

test('parseScorecard coerces and clamps scores', () => {
  const card = parseScorecard(JSON.stringify(withRubric(['4', 7, 0, 3.6])), topics);
  assert.deepEqual(card.rubric.map((r) => r.score), [4, 5, 1, 4]);
  assert.equal(parseScorecard(JSON.stringify(withRubric(['great', 3, 3, 3])), topics), null);
});

test('parseScorecard canonicalises session topics and drops invented ones', () => {
  const card = parseScorecard(
    JSON.stringify({
      ...valid,
      topics: [
        { name: 'system design', score: 3, note: 'ok' },
        { name: 'Kubernetes', score: 5, note: 'never asked' },
      ],
    }),
    topics,
  );
  assert.deepEqual(card.topics.map((t) => t.name), ['System Design']);
});

test('parseScorecard rejects invalid input', () => {
  const missing = { ...valid, rubric: valid.rubric.slice(0, 3) };
  assert.equal(parseScorecard(JSON.stringify(missing), topics), null);
  assert.equal(parseScorecard('{not json}', topics), null);
  assert.equal(parseScorecard('no braces here', topics), null);
  assert.equal(parseScorecard(JSON.stringify({ ...valid, focusAreas: [] }), topics), null);
});

test('parseScorecard caps notes and focus areas', () => {
  const long = { ...valid, focusAreas: ['a', 'b', 'c', 'd', 'e'] };
  long.rubric = valid.rubric.map((r) => ({ ...r, note: 'x'.repeat(300) }));
  const card = parseScorecard(JSON.stringify(long), topics);
  assert.ok(card.rubric.every((r) => r.note.length <= 160));
  assert.equal(card.focusAreas.length, 3);
});
