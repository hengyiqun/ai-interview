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
