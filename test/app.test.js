import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { createSessionStore } from '../src/sessions.js';
import { END_INSTRUCTION } from '../src/coach.js';

let server, base, ai, sessions;

const SCORE = {
  rubric: ['Correctness', 'Depth', 'Communication', 'Structure'].map((name) => ({ name, score: 4, note: 'ok' })),
  topics: [],
  focusAreas: ['Practise caching'],
};

beforeEach(async () => {
  ai = {
    chatCalls: [],
    scoreCalls: 0,
    scoreReply: JSON.stringify(SCORE),
    transcribe: async () => 'my answer',
    chat: async (messages) => {
      if (messages[0].content.includes('strict grader')) {
        ai.scoreCalls++;
        if (ai.scoreReply instanceof Error) throw ai.scoreReply;
        return ai.scoreReply;
      }
      ai.chatCalls.push(structuredClone(messages));
      return 'Coach reply';
    },
    speak: async () => 'MP3',
  };
  sessions = createSessionStore();
  const app = createApp({ ai, sessions });
  await new Promise((r) => (server = app.listen(0, r)));
  base = `http://127.0.0.1:${server.address().port}`;
});

afterEach(() => new Promise((r) => server.close(r)));

const postJson = (path, body) =>
  fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

const postAudio = (sessionId) =>
  fetch(`${base}/api/turn?sessionId=${sessionId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'audio/webm' },
    body: Buffer.from('fake-audio'),
  });

async function startSession() {
  const res = await postJson('/api/session', { topics: ['System Design'], level: 'junior' });
  return (await res.json()).sessionId;
}

test('session start returns greeting with audio', async () => {
  const res = await postJson('/api/session', { topics: ['System Design'], level: 'mid' });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.coachText, 'Coach reply');
  assert.equal(body.audio, 'MP3');
  assert.ok(body.sessionId);
  const sent = ai.chatCalls[0];
  assert.equal(sent.length, 2);
  assert.equal(sent[0].role, 'system');
  assert.match(sent[0].content, /System Design/);
  assert.deepEqual(sent[1], { role: 'user', content: 'Please begin the interview.' });
});

test('session start applies the requested interview mode', async () => {
  const res = await postJson('/api/session', { topics: ['System Design'], level: 'mid', mode: 'exam' });
  assert.equal(res.status, 200);
  const sent = ai.chatCalls[0];
  assert.match(sent[0].content, /Mode: exam/);
  assert.equal(sessions.get((await res.clone().json()).sessionId).mode, 'exam');
});

test('session start with no topics is 400', async () => {
  const res = await postJson('/api/session', { topics: [], level: 'junior' });
  assert.equal(res.status, 400);
});

test('voice turn transcribes, replies and records history', async () => {
  const id = await startSession();
  const res = await postAudio(id);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.userText, 'my answer');
  assert.equal(body.coachText, 'Coach reply');
  const msgs = sessions.get(id).messages;
  assert.deepEqual(msgs.slice(-2), [
    { role: 'user', content: 'my answer' },
    { role: 'assistant', content: 'Coach reply' },
  ]);
});

test('text turn replies without STT', async () => {
  const id = await startSession();
  ai.transcribe = async () => assert.fail('should not transcribe');
  const res = await postJson('/api/text-turn', { sessionId: id, text: 'typed answer' });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).userText, 'typed answer');
});

test('empty transcript is 422 and does not call chat', async () => {
  const id = await startSession();
  const before = ai.chatCalls.length;
  const msgCount = sessions.get(id).messages.length;
  ai.transcribe = async () => '';
  const res = await postAudio(id);
  assert.equal(res.status, 422);
  assert.match((await res.json()).error, /Didn't catch that/);
  assert.equal(ai.chatCalls.length, before);
  assert.equal(sessions.get(id).messages.length, msgCount);
});

test('unknown session is 404 on every turn route', async () => {
  assert.equal((await postAudio('nope')).status, 404);
  assert.equal((await postJson('/api/text-turn', { sessionId: 'nope', text: 'x' })).status, 404);
  assert.equal((await postJson('/api/end', { sessionId: 'nope' })).status, 404);
});

test('chat failure is 502 and history is rolled back', async () => {
  const id = await startSession();
  const msgCount = sessions.get(id).messages.length;
  ai.chat = async () => {
    throw new Error('Inworld /v1/chat/completions failed (500): boom');
  };
  const res = await postAudio(id);
  assert.equal(res.status, 502);
  assert.match((await res.json()).error, /boom/);
  assert.equal(sessions.get(id).messages.length, msgCount);
});

test('TTS failure still returns text with audio null', async () => {
  const id = await startSession();
  ai.speak = async () => {
    throw new Error('tts down');
  };
  const res = await postAudio(id);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.coachText, 'Coach reply');
  assert.equal(body.audio, null);
});

test('end sends END_INSTRUCTION and returns feedback', async () => {
  const id = await startSession();
  const res = await postJson('/api/end', { sessionId: id });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).coachText, 'Coach reply');
  const last = ai.chatCalls.at(-1).at(-1);
  assert.deepEqual(last, { role: 'user', content: END_INSTRUCTION });
});

test('empty LLM reply is 502 and history is rolled back', async () => {
  const id = await startSession();
  const msgCount = sessions.get(id).messages.length;
  ai.chat = async () => '   ';
  const res = await postJson('/api/text-turn', { sessionId: id, text: 'hi' });
  assert.equal(res.status, 502);
  assert.equal(sessions.get(id).messages.length, msgCount);
});

test('end returns a scorecard after at least one answer', async () => {
  const id = await startSession();
  await postJson('/api/text-turn', { sessionId: id, text: 'my answer' });
  const res = await postJson('/api/end', { sessionId: id });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.coachText, 'Coach reply');
  assert.equal(body.scorecard.rubric.length, 4);
  assert.equal(body.scorecard.overall, 4);
  assert.equal(body.scorecardNote, null);
  const msgs = sessions.get(id).messages;
  assert.deepEqual(msgs.slice(-2), [
    { role: 'user', content: END_INSTRUCTION },
    { role: 'assistant', content: 'Coach reply' },
  ]);
  assert.ok(msgs.every((m) => !m.content.includes('strict grader')));
});

test('end with no answers skips scoring', async () => {
  const id = await startSession();
  const body = await (await postJson('/api/end', { sessionId: id })).json();
  assert.equal(body.scorecard, null);
  assert.equal(body.scorecardNote, 'Answer at least one question to get a scorecard.');
  assert.equal(ai.scoreCalls, 0);
});

test('scoring failure or bad JSON still returns the summary', async () => {
  for (const reply of [new Error('scoring down'), 'not json']) {
    const id = await startSession();
    await postJson('/api/text-turn', { sessionId: id, text: 'my answer' });
    ai.scoreReply = reply;
    const res = await postJson('/api/end', { sessionId: id });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.coachText, 'Coach reply');
    assert.equal(body.scorecard, null);
    assert.equal(body.scorecardNote, 'Scorecard unavailable this time.');
  }
});

test('summary failure on end is 502 and history is rolled back', async () => {
  const id = await startSession();
  await postJson('/api/text-turn', { sessionId: id, text: 'my answer' });
  const msgCount = sessions.get(id).messages.length;
  const stub = ai.chat;
  ai.chat = async (messages) => {
    if (messages[0].content.includes('strict grader')) return stub(messages);
    throw new Error('summary boom');
  };
  const res = await postJson('/api/end', { sessionId: id });
  assert.equal(res.status, 502);
  assert.equal(sessions.get(id).messages.length, msgCount);
});

test('a stalled scoring call times out and the summary still returns', async () => {
  const stalledAi = { ...ai, chat: async (messages) => (messages[0].content.includes('strict grader') ? new Promise(() => {}) : 'Coach reply') };
  const store = createSessionStore();
  const app = createApp({ ai: stalledAi, sessions: store, scoringTimeoutMs: 50 });
  const srv = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  try {
    const url = `http://127.0.0.1:${srv.address().port}`;
    const post = (p, b) => fetch(url + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
    const { sessionId } = await post('/api/session', { topics: ['Graphs'], level: 'junior' });
    await post('/api/text-turn', { sessionId, text: 'answer' });
    const body = await post('/api/end', { sessionId });
    assert.equal(body.coachText, 'Coach reply');
    assert.equal(body.scorecard, null);
    assert.equal(body.scorecardNote, 'Scorecard unavailable this time.');
  } finally {
    await new Promise((r) => srv.close(r));
  }
});
