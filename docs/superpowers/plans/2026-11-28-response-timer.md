# Response Timer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A visible answer clock with per-mode soft and hard limits, a spoken interruption at the hard limit, and answer durations passed to the coach and the scorecard.

**Architecture:** `src/coach.js` owns the limits, the nudge phrases, the time-note formatting and the pacing rule in the prompt. The streaming routes in `src/app.js` send the limits and a pre-synthesised nudge clip at session start, and append a time note to stored answers. `public/app.js` runs the clock and plays the nudge.

**Tech Stack:** Node 26, Express 5, `node:test`, vanilla JS frontend. NDJSON streaming protocol as documented at the top of `src/app.js`.

**Spec:** `docs/superpowers/specs/2026-11-28-response-timer-design.md`

## Global Constraints
- Limits in seconds: coaching, realistic and exam are soft 120 / hard 180; drill is soft 45 / hard 75.
- Nudge phrases: drill is `"Time's up — one sentence, quickly."`; every other mode is `"Let's pause there — give me your conclusion in one sentence."`
- Time note format, appended to the stored answer: `\n\n[Answer time: 2m 41s]` (under 60 seconds: `[Answer time: 45s]`).
- `answerSeconds` counts only if it's a finite number from 0 to 3600 (rounded to whole seconds). Otherwise it's ignored, with no note and no error.
- The `user` stream event always carries the clean answer, without the note.
- The timer never blocks or breaks a turn. A failed or slow nudge synthesis must not fail or noticeably delay session start.

## Review Focus
1. **Garbage `answerSeconds`** (`"abc"`, `-5`, `1e9`, missing). Ignored: the stored answer has no note and the turn succeeds. Tested in Task 2.
2. **Nudge TTS throws or stalls at session start.** The session still streams to `done`, with no `nudge` event. A stalled nudge is cut off by `nudgeTimeoutMs`. Tested in Task 2.
3. **The note leaking into the visible transcript.** The `user` event text equals the clean answer, while the session history holds the noted version. Tested in Task 2.
4. **Exam mode pacing comments.** The prompt tells exam mode to save pacing for the final feedback. Tested in Task 1.
5. **A rolled-back turn.** On a 502 error event, history has no noted answer, and the frontend resumes the clock (manual check in Task 3). Server side tested in Task 2.

---

### Task 1: Limits, phrases, time note and pacing prompt

**Files:**
- Modify: `src/coach.js`, `test/coach.test.js`

**Interfaces:**
- Produces:
  - `ANSWER_LIMITS: Record<mode, {soft: number, hard: number}>`, with keys equal to `INTERVIEW_MODES` values.
  - `nudgePhrase(mode) -> string`.
  - `parseAnswerSeconds(value: unknown) -> number | null`. Accepts numbers or numeric strings.
  - `withAnswerTime(text: string, seconds: number | null) -> string`.
  - `buildSystemPrompt` gains a pacing paragraph for the session's mode.

- [ ] **Step 1: Write the failing tests** in `test/coach.test.js`:
  - `ANSWER_LIMITS.drill` deep-equals `{soft:45, hard:75}`. `ANSWER_LIMITS.coaching`, `realistic` and `exam` each deep-equal `{soft:120, hard:180}`.
  - `nudgePhrase('drill')` is `"Time's up — one sentence, quickly."`. `nudgePhrase('exam')` and `nudgePhrase(undefined)` are the default phrase.
  - `parseAnswerSeconds`:
    - `'161'` → 161, `42.6` → 43, `0` → 0;
    - `'abc'`, `-5`, `3601`, `undefined`, `null`, `Infinity` → `null`.
  - `withAnswerTime`:
    - `('My answer', 161)` → `'My answer\n\n[Answer time: 2m 41s]'`;
    - `('x', 45)` ends with `[Answer time: 45s]`;
    - `('x', 120)` ends with `[Answer time: 2m 0s]`;
    - `('x', null)` → `'x'`.
  - `buildSystemPrompt({topics:['Graphs'], level:'junior', mode:'drill'})` matches `/45 seconds/` and `/Answer time/`. With `mode:'exam'` it matches `/final feedback/`. With no mode it matches `/2 minutes/`.
- [ ] **Step 2:** Run `npm test` and expect FAIL (`ANSWER_LIMITS` is not exported).
- [ ] **Step 3:** Implement in `src/coach.js`. Add the pacing paragraph after the mode guidance. It states:
  - answers should take about the soft limit, phrased as "about 2 minutes" or "about 45 seconds";
  - candidate messages may end with an `[Answer time: …]` note;
  - when the time is over the limit, mention pacing in one short sentence;
  - never mention the note when the answer was within the limit;
  - exam mode: say nothing about pacing during the interview and include it in the final feedback.
- [ ] **Step 4:** Run `npm test` and expect PASS.
- [ ] **Step 5:** Commit with `feat: add answer limits, nudge phrases and pacing prompt`.

### Task 2: Server — limits, nudge clip, answer time

**Files:**
- Modify: `src/app.js`, `test/app.test.js`

**Interfaces:**
- Consumes: everything Task 1 produces.
- Produces:
  - Stream event changes: `{type:'session', sessionId, limits:{soft, hard}}`, a new `{type:'nudge', data}` (base64 MP3, at most once, before `done`, session route only), and `{type:'user', text}` (clean text).
  - `createApp({..., nudgeTimeoutMs = 5000})`.
  - `/api/turn?sessionId=…&answerSeconds=…`; `/api/text-turn` body `{sessionId, text, answerSeconds}`.

- [ ] **Step 1: Write the failing tests** in `test/app.test.js`. The fake `speak` already returns `MP3:<text>`.
  - Session with `mode:'drill'`:
    - `evs[0].limits` deep-equals `{soft:45, hard:75}`;
    - exactly one `nudge` event, with `data === "MP3:Time's up — one sentence, quickly."`, which comes before `done`;
    - the greeting's `audio` events don't include the nudge clip.
  - Session with no mode: limits `{soft:120, hard:180}`.
  - Nudge failure: when `speak` throws only for the nudge phrase, the session reaches `done`, there's no `nudge` event, and the greeting clips are still present.
  - Nudge stall: with `createApp({..., nudgeTimeoutMs: 50})` and `speak` never resolving for the nudge phrase, the session reaches `done` and has no `nudge` event.
  - Text turn with `answerSeconds: 161`: the `user` event text is `'typed answer'`, and the history's user message equals `'typed answer\n\n[Answer time: 2m 41s]'`.
  - Voice turn with `?answerSeconds=45`: the history's user message ends with `[Answer time: 45s]`, and the `user` event is `'my answer'`.
  - For each of `'abc'`, `-5`, `1e9` and missing: the text turn succeeds and the history's user message is exactly `'typed answer'` (Review Focus 1).
  - When `chatStream` throws on a turn with `answerSeconds: 30`: the history length is unchanged (Review Focus 5).
- [ ] **Step 2:** Run `npm test` and expect FAIL.
- [ ] **Step 3:** Implement.
  - `streamReply(session, userContent, emit)` stays as is. The turn helper takes the clean text plus the noted content: it emits `user` with the clean text and stores the noted content.
  - In the session `run`, emit `session` with the limits, start `ai.speak(nudgePhrase(mode))` right away, and stream the greeting. Before returning `done`, await the nudge with a timeout of `nudgeTimeoutMs` (reuse the existing `withTimeout`, with the timeout log message as a parameter or generic). Emit `nudge` when the result is present.
  - The nudge never goes through the sentence or audio queue.
- [ ] **Step 4:** Run `npm test` and expect PASS.
- [ ] **Step 5:** Commit with `feat: send answer limits and nudge clip, record answer time`.

### Task 3: Frontend clock and nudge

**Files:**
- Modify: `public/index.html` (a clock element on the coach card), `public/styles.css`, `public/app.js`

**Interfaces:**
- Consumes: the stream events and request params from Task 2.

- [ ] **Step 1:** Add `<div id="answer-clock" class="answer-clock" hidden aria-live="off">` to the coach card, between the status line and the mic. It contains the time (`m:ss`) and a hint span.
- [ ] **Step 2:** Add a clock in `public/app.js`, `createAnswerClock({onTick})`, with `start()`, `pause() -> seconds`, `resume()`, `reset()` and `seconds()`. It ticks every 250 ms from `performance.now()`.
  - Store the session event's `limits` and `nudge` clip in state. Clear them on reset.
  - Start the clock in `finishReply` when the turn is handed back and the session isn't ended. Show it during the user's turn only.
  - Under the soft limit: neutral. At the soft limit: `.warn` (amber) and the hint "Start wrapping up". At the hard limit: `.over` (red) and the hint "Time's up — wrap up now". Play the nudge clip once per answer, through a separate `Audio`, not the reply player, and skip it if a reply is playing.
  - On sending an answer (mic stop handler or text submit), pause the clock and send `answerSeconds`: as a query parameter for the voice turn, in the JSON body for the text turn.
  - When the turn fails (`handleError` path, not 404), resume the clock. When the turn succeeds, reset it, and the next `finishReply` starts it fresh. Hide it on End and reset.
- [ ] **Step 3:** Styles: the clock uses tabular numbers and a large weight. `.warn` uses an amber colour token and `.over` uses `--danger`, both readable in light and dark mode. Respect `prefers-reduced-motion`; there's no pulsing on the clock itself.
- [ ] **Step 4:** Run `node --check public/app.js` and expect no output. Then run `npm test` and expect PASS.
- [ ] **Step 5: Manual check.** Run `npm start` and choose Drill mode. Expected:
  - the clock appears after the greeting finishes;
  - it turns amber at 0:45;
  - at 1:15 it turns red and the nudge plays once;
  - sending stops the clock;
  - the coach's next reply mentions pacing.
- [ ] **Step 6:** Commit with `feat: show answer clock with spoken time-up nudge`.
