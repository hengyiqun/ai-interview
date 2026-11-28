import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInworldClient } from '../src/inworld.js';

function fakeFetch(responseBody, status = 200) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    return new Response(JSON.stringify(responseBody), { status });
  };
  fn.calls = calls;
  return fn;
}

const opts = (fetchImpl) => ({ apiKey: 'KEY', llmModel: 'm', voice: 'Dennis', fetchImpl });

test('transcribe posts base64 WEBM audio and returns transcript', async () => {
  const f = fakeFetch({ transcription: { transcript: '  hello there ' } });
  const text = await createInworldClient(opts(f)).transcribe(Buffer.from('abc'));
  assert.equal(text, 'hello there');
  const c = f.calls[0];
  assert.equal(c.url, 'https://api.inworld.ai/stt/v1/transcribe');
  assert.equal(c.init.method, 'POST');
  assert.equal(c.init.headers.Authorization, 'Basic KEY');
  assert.equal(c.body.audioData.content, 'YWJj');
  assert.equal(c.body.transcribeConfig.audioEncoding, 'WEBM');
  assert.equal(c.body.transcribeConfig.modelId, 'inworld/inworld-stt-1');
});

test('transcribe returns empty string when transcript missing', async () => {
  const f = fakeFetch({});
  assert.equal(await createInworldClient(opts(f)).transcribe(Buffer.from('x')), '');
});

test('chat sends model + messages and returns content', async () => {
  const f = fakeFetch({ choices: [{ message: { content: 'Hi!' } }] });
  const messages = [{ role: 'user', content: 'yo' }];
  assert.equal(await createInworldClient(opts(f)).chat(messages), 'Hi!');
  assert.equal(f.calls[0].url, 'https://api.inworld.ai/v1/chat/completions');
  assert.deepEqual(f.calls[0].body, { model: 'm', messages });
});

test('speak requests MP3 from inworld-tts-2 and returns base64 audio', async () => {
  const f = fakeFetch({ audioContent: 'QUJD' });
  assert.equal(await createInworldClient(opts(f)).speak('hi'), 'QUJD');
  assert.equal(f.calls[0].url, 'https://api.inworld.ai/tts/v1/voice');
  assert.deepEqual(f.calls[0].body, {
    text: 'hi',
    voiceId: 'Dennis',
    modelId: 'inworld-tts-2',
    audioConfig: { audioEncoding: 'MP3' },
  });
});

test('non-2xx rejects with status and message', async () => {
  const f = fakeFetch({ message: 'bad key' }, 401);
  await assert.rejects(createInworldClient(opts(f)).chat([]), /401.*bad key/);
});

function sseFetch(lines, status = 200) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    const enc = new TextEncoder();
    // Split the payload awkwardly so events straddle network chunks.
    const payload = lines.join('');
    const body = new ReadableStream({
      start(c) {
        for (let i = 0; i < payload.length; i += 7) c.enqueue(enc.encode(payload.slice(i, i + 7)));
        c.close();
      },
    });
    return new Response(body, { status, headers: { 'Content-Type': 'text/event-stream' } });
  };
  fn.calls = calls;
  return fn;
}
const delta = (content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;

test('chatStream yields content deltas and requests stream:true', async () => {
  const f = sseFetch([
    `data: ${JSON.stringify({ choices: [{ delta: { role: 'assistant', content: null } }] })}\n\n`,
    delta('Hello'),
    `: keepalive\n\n`,
    `data: ${JSON.stringify({ choices: [{ delta: {} }] })}\n\n`,
    delta(' world.'),
    'data: [DONE]\n\n',
  ]);
  const out = [];
  for await (const d of createInworldClient(opts(f)).chatStream([{ role: 'user', content: 'hi' }])) out.push(d);
  assert.deepEqual(out, ['Hello', ' world.']);
  assert.equal(f.calls[0].url, 'https://api.inworld.ai/v1/chat/completions');
  assert.equal(f.calls[0].body.stream, true);
  assert.equal(f.calls[0].body.model, 'm');
});

test('chatStream throws on a mid-stream error event', async () => {
  const f = sseFetch([delta('Hi'), `data: ${JSON.stringify({ error: { message: 'upstream died' } })}\n\n`]);
  const out = [];
  await assert.rejects(async () => {
    for await (const d of createInworldClient(opts(f)).chatStream([])) out.push(d);
  }, /upstream died/);
  assert.deepEqual(out, ['Hi']);
});

test('chatStream throws when the stream ends without [DONE]', async () => {
  const f = sseFetch([delta('Hi')]);
  await assert.rejects(async () => {
    for await (const _ of createInworldClient(opts(f)).chatStream([]));
  }, /ended early/);
});

test('chatStream throws with status on non-2xx', async () => {
  const f = fakeFetch({ error: { message: 'bad key' } }, 401);
  await assert.rejects(async () => {
    for await (const _ of createInworldClient(opts(f)).chatStream([]));
  }, /401.*bad key/);
});
