# AI Interview Coach Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Node.js web app where a spoken AI coach runs mock interviews on topics the user picks, with a live transcript.

**Architecture:** An Express server holds sessions in memory and wraps three Inworld REST calls (STT, chat completions, TTS) behind a small client. The browser records each tap-to-talk answer with MediaRecorder, POSTs the audio, and plays back the MP3 reply. The frontend is plain static HTML/CSS/JS.

**Tech Stack:** Node 26 (built-in `fetch`, `node:test`, `process.loadEnvFile`), Express 5, vanilla JS frontend.

**Spec:** `docs/superpowers/specs/2026-11-28-interview-coach-design.md`

## Global Constraints
- The only runtime dependency is `express`. Tests use `node:test` + `node:assert/strict`, and HTTP tests use built-in `fetch` against `app.listen(0)`.
- Inworld base `https://api.inworld.ai`, header `Authorization: Basic ${INWORLD_API_KEY}` (the key is already base64, so send it as-is).
- STT: `POST /stt/v1/transcribe`, body `{transcribeConfig:{modelId:"inworld/inworld-stt-1", audioEncoding:"WEBM", language:"en-US"}, audioData:{content:<base64>}}`, response `transcription.transcript`.
- LLM: `POST /v1/chat/completions`, `{model, messages}`, response `choices[0].message.content`.
- TTS: `POST /tts/v1/voice`, `{text, voiceId, modelId:"inworld-tts-2", audioConfig:{audioEncoding:"MP3"}}`, response `audioContent` (base64). The maximum is 2000 characters.
- Env: `INWORLD_API_KEY` (required), `INWORLD_LLM_MODEL` (default `openai/gpt-4o-mini`), `INWORLD_VOICE` (default `Dennis`), `PORT` (default `3000`). Load `.env` and `.env.dev` if they exist.
- Coach replies are spoken: plain prose, under about 80 words, one question at a time, no markdown.

## Review Focus
1. **Silent or empty recording:** STT returns an empty transcript. Respond with 422 `{error:"Didn't catch that — try again."}`, don't call the LLM, and leave history unchanged. Tested in Task 3.
2. **Unknown session id** (for example after a server restart): 404 `{error:"Session not found — start a new interview."}`, and the frontend returns to setup. Tested in Task 3.
3. **Inworld failure or bad key:** the route returns 502 `{error:<message>}`. History isn't corrupted (the user message is rolled back), and the frontend re-enables the mic. Tested in Task 3.
4. **TTS fails but the LLM succeeded:** still return `coachText` with `audio:null` so the conversation continues as text. Tested in Task 3.
5. **No topics selected:** `POST /api/session` returns 400, and the Start button is disabled until at least one topic is picked. Tested in Task 3.

---

### Task 1: Project scaffold + coach prompt logic

**Files:**
- Create: `package.json`, `src/coach.js`, `test/coach.test.js`
- Modify: `.gitignore` (add `.env`, `node_modules/`)

**Interfaces:**
- Produces: `PRESET_TOPICS: string[]` (the six spec topics), `buildSystemPrompt({topics: string[], level: 'junior'|'mid'}) -> string`, `END_INSTRUCTION: string` (the user-role message that asks for final feedback: strengths, gaps, what to study, spoken and under about 150 words), `toSpeech(text: string) -> string` (strips markdown `*`, `#`, backticks and list bullets, collapses whitespace, and truncates to 2000 characters at a sentence boundary).

- [ ] **Step 1:** `package.json`: `"type":"module"`, scripts `start: node server.js`, `test: node --test`, dependency `express@^5`. Run `npm install`.
- [ ] **Step 2: Write the failing tests** in `test/coach.test.js`:
  - `buildSystemPrompt({topics:['System Design','Graphs'], level:'mid'})` includes `System Design`, `Graphs` and `mid-level`. With `level:'junior'` it includes `junior`.
  - `toSpeech('**Great** job!\n- Use a `HashMap`')` returns `'Great job! Use a HashMap'`.
  - `toSpeech('A. '.repeat(1500)).length <= 2000`.
  - `PRESET_TOPICS.length === 6`.
- [ ] **Step 3:** Run `npm test` and expect FAIL (module not found).
- [ ] **Step 4:** Implement `src/coach.js`. The system prompt states the persona (a friendly but rigorous interviewer at a tech company), the level calibration, the topics to rotate through, one question at a time, probing follow-ups, a hint when the user is stuck, brief feedback before the next question, plain spoken prose under about 80 words, and coding questions answered verbally (approach, complexity, trade-offs). The first reply greets the user and asks the first question.
- [ ] **Step 5:** Run `npm test` and expect PASS.
- [ ] **Step 6:** Commit with `feat: scaffold project and coach prompt`.

### Task 2: Inworld client

**Files:**
- Create: `src/inworld.js`, `test/inworld.test.js`

**Interfaces:**
- Produces: `createInworldClient({apiKey, llmModel, voice, fetchImpl = fetch}) -> { transcribe(audio: Buffer) -> Promise<string>, chat(messages: {role,content}[]) -> Promise<string>, speak(text: string) -> Promise<string /* base64 mp3 */> }`. On a non-2xx response it throws `Error` whose message is `Inworld <endpoint> failed (<status>): <body message or text>`.

- [ ] **Step 1: Write the failing tests** with a fake `fetchImpl` that records `(url, init)` and returns `new Response(JSON.stringify(...))`:
  - `transcribe(Buffer.from('abc'))` POSTs to `https://api.inworld.ai/stt/v1/transcribe` with header `Authorization: 'Basic KEY'`, body `audioData.content === 'YWJj'` and `transcribeConfig.audioEncoding === 'WEBM'`, and returns `transcription.transcript` (trimmed, or `''` if missing).
  - `chat([...])` sends `{model:'m', messages}` to `/v1/chat/completions` and returns `choices[0].message.content`.
  - `speak('hi')` sends `{text:'hi', voiceId:'Dennis', modelId:'inworld-tts-2', audioConfig:{audioEncoding:'MP3'}}` and returns `audioContent`.
  - A 401 response with body `{message:'bad key'}` rejects with a message matching `/401.*bad key/`.
- [ ] **Step 2:** Run `npm test` and expect FAIL.
- [ ] **Step 3:** Implement with one private `post(path, body)` helper.
- [ ] **Step 4:** Run `npm test` and expect PASS.
- [ ] **Step 5:** Commit with `feat: add Inworld STT/LLM/TTS client`.

### Task 3: Sessions + HTTP API

**Files:**
- Create: `src/sessions.js`, `src/app.js`, `server.js`, `test/app.test.js`

**Interfaces:**
- Consumes: `buildSystemPrompt`, `END_INSTRUCTION`, `toSpeech` (Task 1) and the client shape from Task 2.
- Produces: `createSessionStore() -> { create({topics, level}) -> {id, topics, level, messages}, get(id) -> session|undefined }` (id from `crypto.randomUUID()`, `messages` seeded with the system prompt). `createApp({ai, sessions = createSessionStore()}) -> express app`. Every coach response is shaped `{coachText: string, audio: string|null}`.
- Routes:
  - `POST /api/session` `{topics, level}` returns `{sessionId, coachText, audio}`.
  - `POST /api/turn?sessionId=…` takes a raw body (`express.raw({type:'*/*', limit:'15mb'})`) and returns `{userText, coachText, audio}`.
  - `POST /api/text-turn` `{sessionId, text}` returns the same shape as `/api/turn`.
  - `POST /api/end` `{sessionId}` returns `{coachText, audio}`.
  - Static files are served from `public/`.

- [ ] **Step 1: Write the failing tests** using a fake `ai` (`transcribe` / `chat` / `speak` are stubs you can override per test):
  - Session happy path: 200, `coachText` equals the stubbed chat output, and `audio === 'MP3'`. The chat stub received `[system, user:"Please begin the interview."]`.
  - `topics: []` returns 400.
  - Turn happy path: `userText` equals the transcript, and the session messages end `[..., user, assistant]`.
  - Empty transcript returns 422, and `chat` was not called (Review Focus 1).
  - Unknown sessionId returns 404 on `/api/turn`, `/api/text-turn` and `/api/end` (Review Focus 2).
  - `chat` throws, so the response is 502 with the error message, and the message count is unchanged (Review Focus 3).
  - `speak` throws, so the response is 200 with `audio: null` and coachText present (Review Focus 4).
  - `/api/end` sends `END_INSTRUCTION` as the last user message.
- [ ] **Step 2:** Run `npm test` and expect FAIL.
- [ ] **Step 3:** Implement. The shared helper `respond(session, userContent)` pushes the user message, calls chat (popping the message on error), pushes the assistant reply, then tries `speak(toSpeech(reply))` and falls back to `null`. The "Please begin the interview." kickoff message is stored in history like any other. `server.js` loads `.env`/`.env.dev` when they exist, warns and exits if `INWORLD_API_KEY` is missing, and listens on `PORT`.
- [ ] **Step 4:** Run `npm test` and expect PASS.
- [ ] **Step 5:** Commit with `feat: add session store and interview API`.

### Task 4: Frontend

**Files:**
- Create: `public/index.html`, `public/styles.css`, `public/app.js`

**Interfaces:**
- Consumes: the routes from Task 3.

- [ ] **Step 1:** Setup view: topic chips from the six presets (toggleable), a custom-topic input with an Add button that adds a chip, a Junior/Mid toggle (default Junior), and a Start button disabled until at least one topic is selected (Review Focus 5).
- [ ] **Step 2:** Interview view, laid out as a two-column grid that stacks on narrow screens:
  - Left: a coach card with an avatar circle that pulses while speaking, a status line, a large mic button, Replay and End session buttons, and a "type instead" input + Send.
  - Right: a transcript panel with Coach/You bubbles that auto-scrolls.
- [ ] **Step 3:** Mic flow:
  - On the first tap, `getUserMedia({audio:true})` → `MediaRecorder` (prefer `audio/webm;codecs=opus`). The status shows "Listening… tap to finish".
  - The second tap stops recording and POSTs the Blob to `/api/turn?sessionId=…`. The status shows "Thinking…".
  - Then append the You bubble, then the Coach bubble, and play the audio (`new Audio('data:audio/mpeg;base64,'+audio)`).
  - The status shows "Speaking…", and the mic is disabled until playback ends.
  - If mic permission is denied, show a note and focus the text input.
- [ ] **Step 4:** Error handling:
  - 422: show the message in the status and re-enable the mic.
  - 404: alert and return to setup.
  - Any other error: show it in the status and re-enable the controls.
  - End session posts `/api/end`, shows the feedback bubble styled as a summary, and swaps the mic for a "New interview" button.
- [ ] **Step 5: Verify manually.** Run `npm start`, open `http://localhost:3000`, pick a topic, start, and answer once by voice and once by typing. Expected: the coach speaks, the transcript shows all turns, and End gives spoken feedback.
- [ ] **Step 6:** Commit with `feat: add interview coach frontend`.

### Task 5: README

- [ ] **Step 1:** Rewrite `README.md` with what the app is, the Node 22+ requirement, `npm install`, a `.env` example with all four variables, `npm start`, `npm test`, and a note that sessions are in memory.
- [ ] **Step 2:** Commit with `docs: add setup instructions`.
