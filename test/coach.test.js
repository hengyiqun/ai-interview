import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRESET_TOPICS, buildSystemPrompt, END_INSTRUCTION, INTERVIEW_MODES, toSpeech } from '../src/coach.js';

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
