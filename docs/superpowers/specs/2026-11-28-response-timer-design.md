# Response Timer — Design

## Intent
Show how long the candidate has been answering and push them like a real interviewer would: warn as the answer runs long, cut in out loud when it runs too long, and comment on pacing afterwards.

## Goals / non-goals
- **Goals:** a visible answer clock; soft and hard limits per interview mode; a spoken interruption at the hard limit; the coach (and scorecard) aware of each answer's duration.
- **Non-goals:** auto-stopping the recording, pacing charts or history stats, user-configurable limits.
- **Anti-goal:** the timer must never block or break a turn. If the interruption audio is missing or fails, the clock and warnings still work.

## Approaches
- **A. Clock + warnings + spoken interruption** — chosen, combined with C.
- B. Clock and colour warnings only. Rejected on its own: a silent colour change is easy to ignore mid-answer.
- **C. Coach told each answer's duration** — chosen, combined with A, so pressure comes both during and after the answer.

## Design
**Limits** (one source of truth in `src/coach.js`, `ANSWER_LIMITS`, seconds):

| Mode | Soft | Hard |
|---|---|---|
| coaching, realistic, exam | 120 | 180 |
| drill | 45 | 75 |

**Server**
- The `session` stream event gains `limits: {soft, hard}` for the chosen mode.
- At session start the server also synthesises the interruption phrase in parallel with the greeting and emits `{type:'nudge', data}` (base64 MP3) when it's ready. TTS failure → no nudge event, with a warning in the log.
  - Phrase (all modes except drill): "Let's pause there — give me your conclusion in one sentence."
  - Drill: "Time's up — one sentence, quickly."
- `/api/turn` (query `answerSeconds`) and `/api/text-turn` (body `answerSeconds`) accept the client-measured duration. It's valid when it's a finite number from 0 to 3600; otherwise it's ignored.
- When valid, the message stored in history (and sent to the LLM) is the answer followed by `\n\n[Answer time: 2m 41s]`. The `user` stream event still carries the clean text, so the transcript and the History tab show the answer without the note. The scoring transcript does include the note, so grading can see pacing.
- The system prompt gains a pacing rule: answers should fit the mode's soft limit. When an answer runs past it, mention pacing in one short sentence. In exam mode, save pacing comments for the final feedback. Never mention the time note when the answer was within the limit.

**Frontend**
- A clock (`m:ss`) on the coach card, visible only during the candidate's turn. It starts when the coach's reply finishes playing (the turn is handed back) and stops when the answer is sent (second mic tap or Send).
- Over the soft limit: amber, with "Start wrapping up". Over the hard limit: red, and the nudge clip plays once per answer, unless coach audio is already playing. Recording keeps going.
- The measured whole seconds are sent with the answer. If the turn fails and is rolled back, the clock resumes from where it was rather than resetting.
- Replay doesn't pause the clock, as in a real interview.

## Left to the builder
Exact clock styling and placement on the card, the `m:ss` vs "2m 41s" formatting helpers, and how the clock behaves while the microphone permission prompt is open (counting is fine).
