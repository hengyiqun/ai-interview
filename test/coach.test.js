import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRESET_TOPICS, buildSystemPrompt, END_INSTRUCTION, INTERVIEW_MODES, toSpeech, ANSWER_LIMITS, nudgePhrase, parseAnswerSeconds, withAnswerTime, stripNudge } from '../src/coach.js';

test('PRESET_TOPICS has the six spec topics', () => {
  assert.equal(PRESET_TOPICS.length, 6);
  assert.ok(PRESET_TOPICS.includes('System Design'));
});

test('buildSystemPrompt includes topics and mid-level calibration', () => {
  const p = buildSystemPrompt({ topics: ['System Design', 'Graphs'], level: 'mid' });
  assert.match(p, /System Design/);
  assert.match(p, /Graphs/);
  assert.match(p, /mid-level/);
});

test('buildSystemPrompt calibrates for junior', () => {
  assert.match(buildSystemPrompt({ topics: ['Graphs'], level: 'junior' }), /junior/);
});

test('buildSystemPrompt applies interview modes', () => {
  assert.match(buildSystemPrompt({ topics: ['Graphs'], level: 'junior', mode: INTERVIEW_MODES.realistic }), /minimal/);
  assert.match(buildSystemPrompt({ topics: ['Graphs'], level: 'junior', mode: INTERVIEW_MODES.exam }), /no feedback or hints/);
  assert.match(buildSystemPrompt({ topics: ['Graphs'], level: 'junior', mode: INTERVIEW_MODES.drill }), /rapid, focused/);
});

test('buildSystemPrompt defaults to coaching mode', () => {
  assert.match(buildSystemPrompt({ topics: ['Graphs'], level: 'junior' }), /After each answer/);
});

test('END_INSTRUCTION asks for feedback', () => {
  assert.match(END_INSTRUCTION, /feedback/i);
});

test('toSpeech strips markdown', () => {
  assert.equal(toSpeech('**Great** job!\n- Use a `HashMap`'), 'Great job! Use a HashMap');
});

test('toSpeech truncates to 2000 chars', () => {
  assert.ok(toSpeech('A. '.repeat(1500)).length <= 2000);
});

test('ANSWER_LIMITS per mode', () => {
  assert.deepEqual(ANSWER_LIMITS.drill, { soft: 45, hard: 75 });
  for (const m of ['coaching', 'realistic', 'exam']) assert.deepEqual(ANSWER_LIMITS[m], { soft: 120, hard: 180 });
});

test('nudgePhrase per mode', () => {
  const def = "Let's pause there — give me your conclusion in one sentence.";
  assert.equal(nudgePhrase('drill'), "Time's up — one sentence, quickly.");
  assert.equal(nudgePhrase('exam'), def);
  assert.equal(nudgePhrase(undefined), def);
});

test('parseAnswerSeconds accepts 0–3600 and rejects junk', () => {
  assert.equal(parseAnswerSeconds('161'), 161);
  assert.equal(parseAnswerSeconds(42.6), 43);
  assert.equal(parseAnswerSeconds(0), 0);
  for (const bad of ['abc', -5, 3601, undefined, null, Infinity, '']) assert.equal(parseAnswerSeconds(bad), null);
});

test('withAnswerTime appends a readable note', () => {
  assert.equal(withAnswerTime('My answer', 161), 'My answer\n\n[Answer time: 2m 41s]');
  assert.match(withAnswerTime('x', 45), /\[Answer time: 45s\]$/);
  assert.match(withAnswerTime('x', 120), /\[Answer time: 2m 0s\]$/);
  assert.equal(withAnswerTime('x', null), 'x');
});

test('buildSystemPrompt includes the pacing rule for the mode', () => {
  const drill = buildSystemPrompt({ topics: ['Graphs'], level: 'junior', mode: 'drill' });
  assert.match(drill, /45 seconds/);
  assert.match(drill, /Answer time/);
  assert.match(buildSystemPrompt({ topics: ['Graphs'], level: 'junior', mode: 'exam' }), /not comment on pacing during the interview/);
  assert.match(buildSystemPrompt({ topics: ['Graphs'], level: 'junior' }), /2 minutes/);
});

test('stripNudge removes the coach interruption picked up by the mic', () => {
  assert.equal(
    stripNudge("So I'd use a heap. Let's pause there, give me your conclusion in one sentence. Basically a heap.", 'coaching'),
    "So I'd use a heap. Basically a heap.",
  );
  assert.equal(stripNudge('A heap. TIME’S UP one sentence quickly! Done.', 'drill'), 'A heap. Done.');
  assert.equal(stripNudge('Lets pause there give me your conclusion in one sentence', 'exam'), '');
  assert.equal(stripNudge('I would pause there and give a conclusion.', 'coaching'), 'I would pause there and give a conclusion.');
});
