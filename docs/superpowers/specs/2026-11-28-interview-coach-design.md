# AI Interview Coach — Design

## Intent
A browser-based mock-interview coach for aspiring junior to mid-level software engineers. The user picks the topics they want to practise. A virtual coach asks questions out loud and listens to spoken answers. It then follows up and gives feedback, much like a real interviewer. Speech is the main way to interact, and a live transcript sits at the side. This is a prototype, so there's no production backend or database.

## Goals
- Spoken interview loop: the coach asks a question, the user answers by voice, and the coach reacts with a follow-up, a hint or feedback, then moves on.
- The user picks topics (presets plus free text) and a level (junior or mid) before starting.
- A transcript panel shows both sides of the conversation as it happens.
- At the end of the session, the coach gives a short spoken and written summary: strengths, gaps, and what to study next.

## Non-goals
- Accounts, persistence and a database. Sessions live in server memory and are gone on restart.
- A live code editor or code execution. Coding questions are talked through out loud: approach, complexity and trade-offs.
- Hands-free conversation where the coach jumps in when you pause.

## Anti-goals
- A coach that interrupts or cuts users off while they're thinking.
- Long, lecture-like replies. Spoken answers have to be short to be bearable.

## Constraints
- Node.js 26 (the user upgraded): use built-in `fetch` and `process.loadEnvFile`, so there are no extra dependencies for either.
- All AI goes through Inworld with one API key: STT, LLM (OpenAI-compatible router) and TTS. The key stays server-side in `.env` (`.env.dev` is also loaded if present, since it's already gitignored).

## Approaches
- **A. Tap-to-talk, turn-based (chosen).** The browser records with MediaRecorder (webm/opus), and the user taps to stop. The server then runs Inworld STT, LLM and TTS and sends back text and audio. It's simple and reliable and never interrupts, at the cost of about 2–3 seconds of delay per turn.
- **B. Inworld Realtime speech-to-speech.** Lower latency and feels like a call. Rejected because voice activity detection interrupts the long pauses that are normal in interview answers, and it needs PCM streaming plus a WebSocket proxy.

## Design
**Server (Express, `server.js` + `src/`)**
- `POST /api/session` `{topics[], level}`: creates an in-memory session with its system prompt, asks the LLM for a greeting and first question, and returns `{sessionId, coachText, audio}`.
- `POST /api/turn` (raw audio body plus `sessionId`): STT (`/stt/v1/transcribe`, model `inworld/inworld-stt-1`, encoding `WEBM`), then append to history, then the LLM (`/v1/chat/completions`), then TTS (`/tts/v1/voice`, `inworld-tts-2`, MP3). Returns `{userText, coachText, audio}`.
- `POST /api/text-turn` `{sessionId, text}`: the same flow without STT. This is a typed fallback for when the mic isn't available.
- `POST /api/end` `{sessionId}`: the LLM writes the end-of-session feedback, which is returned with audio.
- Config through env: `INWORLD_API_KEY` (required), `INWORLD_LLM_MODEL` (default `openai/gpt-4o-mini`), `INWORLD_VOICE` (default `Dennis`), `PORT` (default 3000).

**Coach prompt:** An interviewer persona calibrated to the chosen level and topics. One question at a time, with replies under about 80 words because they're spoken aloud. It probes with follow-ups, gives a hint when the user is stuck, briefly tells them what was good or missing, and rotates through the chosen topics. Plain prose only, with no markdown or code blocks, since the text is read aloud.

**Frontend (`public/`, vanilla HTML/CSS/JS, no build step)**
- Setup screen: topic chips (Data Structures & Algorithms, System Design, OOP & Design Patterns, Databases & SQL, Web & APIs, Behavioral), a custom topic field, a junior/mid toggle and a Start button.
- Interview screen: on the left, a coach avatar card with a status ("Speaking…", "Listening…", "Thinking…") and a large mic button (tap to start, tap to stop). There are also End-session and Replay buttons and a small "type instead" box. On the right, a scrolling transcript of Coach and You bubbles.
- Coach audio plays automatically. The mic is disabled while the coach is speaking or thinking.

## Left to the builder
Visual styling, error messages (for example a missing API key or mic permission denied) and file layout within `src/`.
