const BASE_URL = 'https://api.inworld.ai';

export function createInworldClient({ apiKey, llmModel, voice, fetchImpl = fetch }) {
  async function post(path, body) {
    const res = await fetchImpl(`${BASE_URL}${path}`, {
      method: 'POST',
      headers: {
        // The Inworld portal key is already base64-encoded; send as-is.
        Authorization: `Basic ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    const raw = await res.text();
    let data;
    try {
      data = raw ? JSON.parse(raw) : {};
    } catch {
      data = { message: raw };
    }
    if (!res.ok) {
      const detail = data?.error?.message || data?.message || raw || res.statusText;
      throw new Error(`Inworld ${path} failed (${res.status}): ${detail}`);
    }
    return data;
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
