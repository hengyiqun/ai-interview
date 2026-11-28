const BASE_URL = 'https://api.inworld.ai';

function parseBody(raw) {
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    return { message: raw };
  }
}

export function createInworldClient({ apiKey, llmModel, voice, fetchImpl = fetch }) {
  function request(path, body) {
    return fetchImpl(`${BASE_URL}${path}`, {
      method: 'POST',
      headers: {
        // The Inworld portal key is already base64-encoded; send as-is.
        Authorization: `Basic ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
  }

  async function fail(path, res) {
    const raw = await res.text();
    const data = parseBody(raw);
    const detail = data?.error?.message || data?.message || raw || res.statusText;
    throw new Error(`Inworld ${path} failed (${res.status}): ${detail}`);
  }

  async function post(path, body) {
    const res = await request(path, body);
    if (!res.ok) await fail(path, res);
    return parseBody(await res.text());
  }
  return {
    async transcribe(audio) {
      const data = await post('/stt/v1/transcribe', {
        transcribeConfig: {
          modelId: 'inworld/inworld-stt-1',
          audioEncoding: 'WEBM',
          language: 'en-US',
        },
        audioData: { content: Buffer.from(audio).toString('base64') },
      });
      return (data?.transcription?.transcript ?? '').trim();
    },

    // Yields text deltas from a streamed chat completion (OpenAI-style SSE).
    async *chatStream(messages) {
      const path = '/v1/chat/completions';
      const res = await request(path, { model: llmModel, messages, stream: true });
      if (!res.ok) await fail(path, res);
      const decoder = new TextDecoder();
      let buffer = '';
      for await (const bytes of res.body) {
        buffer += decoder.decode(bytes, { stream: true });
        let nl;
        while ((nl = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (data === '[DONE]') return;
          const event = parseBody(data);
          if (event.error) throw new Error(`Inworld ${path} stream failed: ${event.error.message ?? 'unknown error'}`);
          const content = event.choices?.[0]?.delta?.content;
          if (content) yield content;
        }
      }
      throw new Error(`Inworld ${path} stream ended early.`);
    },

    async chat(messages) {
      const data = await post('/v1/chat/completions', { model: llmModel, messages });
      return data?.choices?.[0]?.message?.content ?? '';
    },

    async speak(text) {
      const data = await post('/tts/v1/voice', {
        text,
        voiceId: voice,
        modelId: 'inworld-tts-2',
        audioConfig: { audioEncoding: 'MP3' },
      });
      return data.audioContent;
    },
  };
}
