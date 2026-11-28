# End-of-Session Scorecard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a session ends, return and show a rubric scorecard alongside the spoken summary.

**Architecture:** A new `src/scorecard.js` builds the scoring prompt from session history and turns the model's reply into a validated scorecard (or `null`). `/api/end` runs the summary and the scoring call concurrently and returns both. The frontend renders a card at the end of the transcript.

**Tech Stack:** Node 26, Express 5, `node:test`, vanilla JS frontend.

**Spec:** `docs/superpowers/specs/2026-11-28-scorecard-design.md`

## Global Constraints
- The only runtime dependency is still `express`.
- The scorecard never fails or blocks the end of a session. Any scoring problem gives `scorecard: null`, and the summary behaves exactly as today.
- Rubric names, exactly and in this order: `Correctness`, `Depth`, `Communication`, `Structure`.
- Scores are whole numbers 1–5 (clamp and round). `overall` is the mean of the rubric scores rounded to 1 decimal. Notes are trimmed and capped at 160 characters. `focusAreas` has 1–3 items.
- The scoring call uses the same `ai.chat` (same model) and never writes to session history.
- Null-scorecard copy: no answers → `"Answer at least one question to get a scorecard."`; any failure → `"Scorecard unavailable this time."`

## Review Focus
1. **The model wraps the JSON in ```json fences or adds prose around it.** Still parsed. Tested in Task 1.
2. **Scores come back as strings ("4"), out of range (7, 0) or as decimals.** Coerced and clamped. Non-numeric values make the scorecard invalid (null). Tested in Task 1.
3. **The model invents a topic the user never picked.** Dropped. Topic names use the session's own spelling. Tested in Task 1.
4. **The scoring call throws while the summary succeeds.** 200 with `scorecard: null`, the failure note, and the summary intact. Tested in Task 2.
5. **The user ends right after the greeting.** No scoring call is made, and the note is the no-answers copy. Tested in Task 2.

---

### Task 1: Scorecard module

**Files:**
- Create: `src/scorecard.js`, `test/scorecard.test.js`
- Modify: `src/coach.js` (export `KICKOFF_MESSAGE = 'Please begin the interview.'`), `src/app.js` (import it in place of the local `KICKOFF` constant)

**Interfaces:**
- Produces:
  - `KICKOFF_MESSAGE: string` from `src/coach.js`.
  - `buildScoringMessages(session: {topics, level, messages}) -> {role,content}[] | null`. Returns null when there are no candidate answers. Candidate answers are user messages other than `KICKOFF_MESSAGE` and `END_INSTRUCTION`; the system message is excluded.
    - Output: `[{role:'system', content: SCORING_PROMPT + topics + level}, {role:'user', content: transcript}]`.
    - The transcript has one line per turn: `Interviewer: …` / `Candidate: …`.
  - `parseScorecard(text: string, topics: string[]) -> Scorecard | null`, where `Scorecard = {overall: number, rubric: {name, score, note}[4], topics: {name, score, note}[], focusAreas: string[]}`.
  - `SCORING_PROMPT: string`. It tells the model it is a strict grader and to reply with JSON only, in exactly the shape `{rubric:[{name,score,note}], topics:[{name,score,note}], focusAreas:[string]}`, with the four rubric names, scores 1–5, topics only if actually discussed, and notes of one short sentence.

- [ ] **Step 1: Write the failing tests** in `test/scorecard.test.js`:
  - `buildScoringMessages` on a session whose messages are `[system, user:KICKOFF_MESSAGE, assistant:'Q1?']` returns `null`.
  - With `[system, user:KICKOFF_MESSAGE, assistant:'Q1?', user:'A1', assistant:'Q2?', user:END_INSTRUCTION]`:
    - the result has length 2 and `[0].role === 'system'`;
    - `[0].content` includes `System Design`;
    - `[1].content` includes `Interviewer: Q1?` and `Candidate: A1`;
    - `[1].content` doesn't include `KICKOFF_MESSAGE` or `END_INSTRUCTION`;
    - no message contains the interview system prompt text.
  - `parseScorecard(valid JSON, ['System Design'])`:
    - returns the rubric in the canonical order;
    - `overall === 3.5` for scores 4, 3, 4, 3.
  - Wrapped input (` ```json\n{…}\n``` ` with prose before it) parses the same as bare JSON (Review Focus 1).
  - Scores `"4"`, `7`, `0` and `3.6` become `4`, `5`, `1` and `4`. A score of `"great"` gives `null` (Review Focus 2).
  - Topic `{name:'system design'}` maps to `'System Design'`. Topic `'Kubernetes'` (not in the session) is dropped (Review Focus 3).
  - A missing rubric item, invalid JSON, or text with no `{` all give `null`.
  - A 300-character note is capped at 160. Five focusAreas become 3. Zero focusAreas give `null`.
- [ ] **Step 2:** Run `npm test` and expect FAIL (cannot find module `../src/scorecard.js`).
- [ ] **Step 3:** Implement `src/scorecard.js` and the `KICKOFF_MESSAGE` export.
  - Extract the JSON as the slice from the first `{` to the last `}`, then `JSON.parse` it inside try/catch.
  - Match rubric and topic names case-insensitively.
- [ ] **Step 4:** Run `npm test` and expect PASS, including all existing tests.
- [ ] **Step 5:** Commit with `feat: add scorecard prompt builder and parser`.

### Task 2: Return the scorecard from `/api/end`

**Files:**
- Modify: `src/app.js` (`/api/end` handler), `test/app.test.js`

**Interfaces:**
- Consumes: `buildScoringMessages` and `parseScorecard` (Task 1).
- Produces: the `/api/end` response `{coachText, audio, scorecard: Scorecard|null, scorecardNote: string|null}`. `scorecardNote` is null exactly when `scorecard` is non-null.

- [ ] **Step 1: Write the failing tests** in `test/app.test.js`. Make the `ai.chat` stub detect scoring calls with `messages[0].content.includes('strict grader')` and return `ai.scoreReply` (default: valid scorecard JSON). Scoring calls aren't recorded in `ai.chatCalls`, so the existing tests keep their meaning.
  - After one text turn, `/api/end` returns 200 with `coachText === 'Coach reply'`, `scorecard.rubric.length === 4`, and `scorecardNote === null`.
  - Ending right after the session starts: `scorecard === null`, `scorecardNote === 'Answer at least one question to get a scorecard.'`, and the scoring stub was never called (Review Focus 5).
  - When the scoring call throws: 200, `coachText` present, `scorecard === null`, `scorecardNote === 'Scorecard unavailable this time.'` (Review Focus 4).
  - `ai.scoreReply = 'not json'` gives the same result as the scoring failure.
  - When the summary chat throws: 502, and the message count is unchanged (the existing rollback still holds).
  - Session history after a successful end contains no scoring messages: the last two messages are `END_INSTRUCTION` and the summary.
- [ ] **Step 2:** Run `npm test` and expect FAIL.
- [ ] **Step 3:** Implement. Build the scoring messages *before* calling `respond`, because `respond` pushes `END_INSTRUCTION`. Then start `respond(session, END_INSTRUCTION)` and the scoring `ai.chat` together. Await the summary; it propagates its errors as today. Await the scoring result with errors caught, then parse it. Log a warning when scoring fails.
- [ ] **Step 4:** Run `npm test` and expect PASS.
- [ ] **Step 5:** Commit with `feat: return scorecard from end of session`.

### Task 3: Scorecard panel

**Files:**
- Modify: `public/app.js` (End handler + a new `renderScorecard(scorecard, note)`), `public/styles.css`

**Interfaces:**
- Consumes: the `/api/end` response from Task 2.

- [ ] **Step 1:** In the End handler, after the summary bubble, call `renderScorecard(data.scorecard, data.scorecardNote)`. It appends a `.scorecard` card to `#transcript` and scrolls to it. Build every string with `textContent`.
  - Header: "Scorecard" with `overall / 5`.
  - Rubric rows: name, a 5-segment bar, the score and the note.
  - A "Topics" section, only if there are any topics.
  - A "Focus next" bulleted list.
  - When the scorecard is null, the card contains only the note.
- [ ] **Step 2:** Styles: the card uses the existing surface, border and radius tokens, and works in light and dark mode. Filled bar segments use `--accent`, empty ones `--border`. Rows are a grid of name / bar / score / note, and the note wraps under the name on narrow screens.
- [ ] **Step 3:** Run `node --check public/app.js` and expect no output. Then run `npm test` and expect PASS.
- [ ] **Step 4: Verify manually.** Run `npm start` with a key, do one turn, and press End session. Expected: the summary bubble, then the scorecard card. Without a key, run the app with a stub `ai` (as in the earlier smoke test) and confirm the `/api/end` JSON includes `scorecard`.
- [ ] **Step 5:** Commit with `feat: show scorecard panel at end of session`.
