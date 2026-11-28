import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { createSessionStore } from '../src/sessions.js';
import { END_INSTRUCTION, KICKOFF_MESSAGE } from '../src/coach.js';

let server, base, ai, sessions;

const SCORE = {
  rubric: ['Correctness', 'Depth', 'Communication', 'Structure'].map((name) => ({ name, score: 4, note: 'ok' })),
  topics: [],
  focusAreas: ['Practise caching'],
};

function fakeAi() {
  const fake = {
    chatCalls: [],
    scoreCalls: 0,
    scoreReply: JSON.stringify(SCORE),
    reply: ['Good start. ', 'Now, how would', ' you scale it?'],
    transcribe: async () => 'my answer',
    async *chatStream(messages) {
      fake.chatCalls.push(structuredClone(messages));
      for (const d of fake.reply) yield d;
    },
    chat: async () => {
      fake.scoreCalls++;
      if (fake.scoreReply instanceof Error) throw fake.scoreReply;
      return fake.scoreReply;
    },
    speak: async (text) => `MP3:${text}`,
  };
  return fake;
}
const COACH_TEXT = 'Good start. Now, how would you scale it?';

async function listen(app) {
  const srv = await new Promise((r) => {
    const s = app.listen(0, () => r(s));
  });
  return { srv, url: `http://127.0.0.1:${srv.address().port}` };
}

beforeEach(async () => {
  ai = fakeAi();
  sessions = createSessionStore();
  ({ srv: server, url: base } = await listen(createApp({ ai, sessions })));
});

afterEach(() => new Promise((r) => server.close(r)));

const postJson = (path, body, url = base) =>
  fetch(url + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

const postAudio = (sessionId) =>
  fetch(`${base}/api/turn?sessionId=${sessionId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'audio/webm' },
    body: Buffer.from('fake-audio'),
  });

async function events(res) {
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /application\/x-ndjson/);
  return (await res.text()).split('\n').filter(Boolean).map((l) => JSON.parse(l));
}
const ofType = (evs, type) => evs.filter((e) => e.type === type);

async function startSession(url = base) {
  const evs = await events(await postJson('/api/session', { topics: ['System Design'], level: 'junior' }, url));
  return evs[0].sessionId;
}

test('session start streams sessionId, text, per-sentence audio, then done', async () => {
  const evs = await events(await postJson('/api/session', { topics: ['System Design'], level: 'mid' }));
  assert.equal(evs[0].type, 'session');
  assert.ok(evs[0].sessionId);
  assert.equal(ofType(evs, 'text').map((e) => e.delta).join(''), COACH_TEXT);
  assert.deepEqual(ofType(evs, 'audio').map((e) => e.data), ['MP3:Good start.', 'MP3:Now, how would you scale it?']);
  assert.deepEqual(evs.at(-1), { type: 'done', coachText: COACH_TEXT });
  const sent = ai.chatCalls[0];
  assert.equal(sent.length, 2);
  assert.equal(sent[0].role, 'system');
  assert.match(sent[0].content, /System Design/);
  assert.deepEqual(sent[1], { role: 'user', content: KICKOFF_MESSAGE });
});

test('session start applies the requested interview mode', async () => {
  const evs = await events(await postJson('/api/session', { topics: ['System Design'], level: 'mid', mode: 'exam' }));
  const sent = ai.chatCalls[0];
  assert.match(sent[0].content, /Mode: exam/);
  assert.equal(sessions.get(evs[0].sessionId).mode, 'exam');
});

test('session start with no topics is 400', async () => {
  const res = await postJson('/api/session', { topics: [], level: 'junior' });
  assert.equal(res.status, 400);
});

test('voice turn emits the transcript first and records history', async () => {
  const id = await startSession();
  const evs = await events(await postAudio(id));
  assert.deepEqual(evs[0], { type: 'user', text: 'my answer' });
  assert.equal(evs.at(-1).coachText, COACH_TEXT);
  assert.deepEqual(sessions.get(id).messages.slice(-2), [
    { role: 'user', content: 'my answer' },
    { role: 'assistant', content: COACH_TEXT },
  ]);
});

test('text turn replies without STT', async () => {
  const id = await startSession();
  ai.transcribe = async () => assert.fail('should not transcribe');
  const evs = await events(await postJson('/api/text-turn', { sessionId: id, text: 'typed answer' }));
  assert.deepEqual(evs[0], { type: 'user', text: 'typed answer' });
  assert.equal(evs.at(-1).type, 'done');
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

test('chat failure mid-stream emits a 502 error event and rolls back history', async () => {
  const id = await startSession();
  const msgCount = sessions.get(id).messages.length;
  ai.chatStream = async function* () {
    yield 'Partial. ';
    throw new Error('Inworld stream failed: boom');
  };
  const evs = await events(await postAudio(id));
  const last = evs.at(-1);
  assert.equal(last.type, 'error');
  assert.equal(last.status, 502);
  assert.match(last.error, /boom/);
  assert.equal(ofType(evs, 'done').length, 0);
  assert.equal(sessions.get(id).messages.length, msgCount);
});

test('no audio is emitted after an error event', async () => {
  const id = await startSession();
  let releaseSpeak;
  ai.speak = () => new Promise((r) => (releaseSpeak = () => r('MP3:late')));
  ai.chatStream = async function* () {
    yield 'First sentence. ';
    throw new Error('boom');
  };
  const res = await postAudio(id);
  setTimeout(() => releaseSpeak?.(), 20);
  const evs = await events(res);
  assert.equal(evs.at(-1).type, 'error');
  assert.equal(ofType(evs, 'audio').length, 0);
});

test('empty reply emits a 502 error event and rolls back history', async () => {
  const id = await startSession();
  const msgCount = sessions.get(id).messages.length;
  ai.reply = ['  '];
  const evs = await events(await postJson('/api/text-turn', { sessionId: id, text: 'hi' }));
  assert.equal(evs.at(-1).type, 'error');
  assert.equal(evs.at(-1).status, 502);
  assert.equal(sessions.get(id).messages.length, msgCount);
});

test('TTS failure still completes with text and no audio', async () => {
  const id = await startSession();
  ai.speak = async () => {
    throw new Error('tts down');
  };
  const evs = await events(await postAudio(id));
  assert.equal(ofType(evs, 'audio').length, 0);
  assert.equal(evs.at(-1).coachText, COACH_TEXT);
});

test('audio clips arrive in sentence order even when TTS finishes out of order', async () => {
  const id = await startSession();
  ai.speak = (text) => new Promise((r) => setTimeout(() => r(`MP3:${text}`), text.startsWith('Good') ? 40 : 5));
  const evs = await events(await postJson('/api/text-turn', { sessionId: id, text: 'hi' }));
  assert.deepEqual(ofType(evs, 'audio').map((e) => e.data), ['MP3:Good start.', 'MP3:Now, how would you scale it?']);
});

test('first audio is sent before the LLM finishes', async () => {
  const id = await startSession();
  let releaseRest;
  const gate = new Promise((r) => (releaseRest = r));
  ai.chatStream = async function* () {
    yield 'First sentence. Then';  // the splitter needs the next word to confirm a '.' boundary
    await gate;
    yield ' the second.';
  };
  const res = await postJson('/api/text-turn', { sessionId: id, text: 'hi' });
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let seen = '';
  while (!seen.includes('"type":"audio"')) {
    const { value, done } = await reader.read();
    assert.ok(!done, 'stream ended before any audio arrived');
    seen += decoder.decode(value, { stream: true });
  }
  assert.ok(!seen.includes('"type":"done"'));
  releaseRest();
  while (!(await reader.read()).done);
});

test('end streams the summary then a done event with the scorecard', async () => {
  const id = await startSession();
  await events(await postJson('/api/text-turn', { sessionId: id, text: 'my answer' }));
  const evs = await events(await postJson('/api/end', { sessionId: id }));
  const last = evs.at(-1);
  assert.equal(last.type, 'done');
  assert.equal(last.coachText, COACH_TEXT);
  assert.equal(last.scorecard.rubric.length, 4);
  assert.equal(last.scorecard.overall, 4);
  assert.equal(last.scorecardNote, null);
  assert.deepEqual(ai.chatCalls.at(-1).at(-1), { role: 'user', content: END_INSTRUCTION });
  const msgs = sessions.get(id).messages;
  assert.deepEqual(msgs.slice(-2), [
    { role: 'user', content: END_INSTRUCTION },
    { role: 'assistant', content: COACH_TEXT },
  ]);
  assert.ok(msgs.every((m) => !m.content.includes('strict grader')));
});

test('end with no answers skips scoring', async () => {
  const id = await startSession();
  const last = (await events(await postJson('/api/end', { sessionId: id }))).at(-1);
  assert.equal(last.scorecard, null);
  assert.equal(last.scorecardNote, 'Answer at least one question to get a scorecard.');
  assert.equal(ai.scoreCalls, 0);
});

test('scoring failure or bad JSON still completes the summary', async () => {
  for (const reply of [new Error('scoring down'), 'not json']) {
    const id = await startSession();
    await events(await postJson('/api/text-turn', { sessionId: id, text: 'my answer' }));
    ai.scoreReply = reply;
    const last = (await events(await postJson('/api/end', { sessionId: id }))).at(-1);
    assert.equal(last.coachText, COACH_TEXT);
    assert.equal(last.scorecard, null);
    assert.equal(last.scorecardNote, 'Scorecard unavailable this time.');
  }
});

test('summary failure on end emits an error event and rolls back history', async () => {
  const id = await startSession();
  await events(await postJson('/api/text-turn', { sessionId: id, text: 'my answer' }));
  const msgCount = sessions.get(id).messages.length;
  ai.chatStream = async function* () {
    throw new Error('summary boom');
  };
  const evs = await events(await postJson('/api/end', { sessionId: id }));
  assert.equal(evs.at(-1).type, 'error');
  assert.equal(evs.at(-1).status, 502);
  assert.equal(sessions.get(id).messages.length, msgCount);
});

test('a stalled scoring call times out and the summary still completes', async () => {
  const stalled = fakeAi();
  stalled.chat = () => new Promise(() => {});
  const { srv, url } = await listen(createApp({ ai: stalled, sessions: createSessionStore(), scoringTimeoutMs: 50 }));
  try {
    const id = await startSession(url);
    await events(await postJson('/api/text-turn', { sessionId: id, text: 'answer' }, url));
    const last = (await events(await postJson('/api/end', { sessionId: id }, url))).at(-1);
    assert.equal(last.coachText, COACH_TEXT);
    assert.equal(last.scorecard, null);
    assert.equal(last.scorecardNote, 'Scorecard unavailable this time.');
  } finally {
    await new Promise((r) => srv.close(r));
  }
});

test('TTS runs at most 3 sentences at once and keeps every clip', async () => {
  const id = await startSession();
  ai.reply = ['One. Two. Three. Four. Five. Six.'];
  let inFlight = 0;
  let peak = 0;
  ai.speak = async (text) => {
    peak = Math.max(peak, ++inFlight);
    await new Promise((r) => setTimeout(r, 10));
    inFlight--;
    return `MP3:${text}`;
  };
  const evs = await events(await postJson('/api/text-turn', { sessionId: id, text: 'hi' }));
  assert.ok(peak <= 3, `peak concurrency was ${peak}`);
  assert.deepEqual(ofType(evs, 'audio').map((e) => e.data), ['One.', 'Two.', 'Three.', 'Four.', 'Five.', 'Six.'].map((s) => `MP3:${s}`));
});

test('a failed TTS sentence is retried once before being skipped', async () => {
  const id = await startSession();
  ai.reply = ['One. Two.'];
  const attempts = {};
  ai.speak = async (text) => {
    attempts[text] = (attempts[text] ?? 0) + 1;
    if (text === 'Two.' && attempts[text] === 1) throw new Error('429 rate limited');
    return `MP3:${text}`;
  };
  const evs = await events(await postJson('/api/text-turn', { sessionId: id, text: 'hi' }));
  assert.deepEqual(ofType(evs, 'audio').map((e) => e.data), ['MP3:One.', 'MP3:Two.']);
  assert.equal(attempts['Two.'], 2);
});

const NUDGE_DRILL = "Time's up — one sentence, quickly.";
const NUDGE_DEFAULT = "Let's pause there — give me your conclusion in one sentence.";

test('session sends the mode limits and one nudge clip before done', async () => {
  const evs = await events(await postJson('/api/session', { topics: ['Graphs'], level: 'junior', mode: 'drill' }));
  assert.deepEqual(evs[0].limits, { soft: 45, hard: 75 });
  const nudges = ofType(evs, 'nudge');
  assert.equal(nudges.length, 1);
  assert.equal(nudges[0].data, `MP3:${NUDGE_DRILL}`);
  assert.ok(evs.indexOf(nudges[0]) < evs.length - 1);
  assert.equal(evs.at(-1).type, 'done');
  assert.ok(!ofType(evs, 'audio').some((e) => e.data.includes(NUDGE_DRILL)));
});

test('session without a mode uses the default limits', async () => {
  const evs = await events(await postJson('/api/session', { topics: ['Graphs'], level: 'junior' }));
  assert.deepEqual(evs[0].limits, { soft: 120, hard: 180 });
});

test('a failed nudge synthesis does not affect the greeting', async () => {
  ai.speak = async (text) => {
    if (text === NUDGE_DEFAULT) throw new Error('tts down');
    return `MP3:${text}`;
  };
  const evs = await events(await postJson('/api/session', { topics: ['Graphs'], level: 'junior' }));
  assert.equal(evs.at(-1).type, 'done');
  assert.equal(ofType(evs, 'nudge').length, 0);
  assert.equal(ofType(evs, 'audio').length, 2);
});

test('a stalled nudge synthesis is cut off by nudgeTimeoutMs', async () => {
  const slow = fakeAi();
  slow.speak = (text) => (text === NUDGE_DEFAULT ? new Promise(() => {}) : Promise.resolve(`MP3:${text}`));
  const { srv, url } = await listen(createApp({ ai: slow, sessions: createSessionStore(), nudgeTimeoutMs: 50 }));
  try {
    const evs = await events(await postJson('/api/session', { topics: ['Graphs'], level: 'junior' }, url));
    assert.equal(evs.at(-1).type, 'done');
    assert.equal(ofType(evs, 'nudge').length, 0);
  } finally {
    await new Promise((r) => srv.close(r));
  }
});

test('text turn stores the answer time but shows the clean answer', async () => {
  const id = await startSession();
  const evs = await events(await postJson('/api/text-turn', { sessionId: id, text: 'typed answer', answerSeconds: 161 }));
  assert.deepEqual(evs[0], { type: 'user', text: 'typed answer' });
  const userMsg = sessions.get(id).messages.at(-2);
  assert.deepEqual(userMsg, { role: 'user', content: 'typed answer\n\n[Answer time: 2m 41s]' });
});

test('voice turn takes answerSeconds from the query string', async () => {
  const id = await startSession();
  const res = await fetch(`${base}/api/turn?sessionId=${id}&answerSeconds=45`, {
    method: 'POST',
    headers: { 'Content-Type': 'audio/webm' },
    body: Buffer.from('fake-audio'),
  });
  const evs = await events(res);
  assert.deepEqual(evs[0], { type: 'user', text: 'my answer' });
  assert.match(sessions.get(id).messages.at(-2).content, /\[Answer time: 45s\]$/);
});

test('junk answerSeconds is ignored', async () => {
  for (const answerSeconds of ['abc', -5, 1e9, undefined]) {
    const id = await startSession();
    const evs = await events(await postJson('/api/text-turn', { sessionId: id, text: 'typed answer', answerSeconds }));
    assert.equal(evs.at(-1).type, 'done');
    assert.equal(sessions.get(id).messages.at(-2).content, 'typed answer');
  }
});

test('a failed turn with an answer time leaves history unchanged', async () => {
  const id = await startSession();
  const before = sessions.get(id).messages.length;
  ai.chatStream = async function* () {
    throw new Error('boom');
  };
  const evs = await events(await postJson('/api/text-turn', { sessionId: id, text: 'x', answerSeconds: 30 }));
  assert.equal(evs.at(-1).type, 'error');
  assert.equal(sessions.get(id).messages.length, before);
});

test('voice transcript has the coach interruption stripped out', async () => {
  const id = await startSession();
  ai.transcribe = async () => "I'd use a heap. Let's pause there — give me your conclusion in one sentence. So, a heap.";
  const evs = await events(await postAudio(id));
  assert.deepEqual(evs[0], { type: 'user', text: "I'd use a heap. So, a heap." });
  assert.equal(sessions.get(id).messages.at(-2).content, "I'd use a heap. So, a heap.");
});

test('a transcript that was only the interruption is 422', async () => {
  const id = await startSession();
  ai.transcribe = async () => "Let's pause there, give me your conclusion in one sentence.";
  const res = await postAudio(id);
  assert.equal(res.status, 422);
});
