# End-of-Session Scorecard — Design

## Intent
When the user presses End session they get a written scorecard alongside the spoken summary, so feedback is concrete and glanceable rather than a paragraph heard once. It's a quick panel: look at it, then move on.

## Goals / non-goals
- **Goal:** rubric scores with a short reason each, per-topic scores for the topics actually covered, and 2–3 focus areas, all visible right after ending.
- **Non-goals (for now):** saving scorecards, history across sessions, export/print, sharing.
- **Anti-goal:** the scorecard must never break or block the end of a session. If scoring fails, the spoken summary still works exactly as today.

## Approaches
- **A. Separate scoring call in parallel with the summary, returned from `/api/end` — chosen.** Smallest change, fails safely (`scorecard: null`), and keeps the strict JSON prompt away from the natural spoken summary. Cost: `/api/end` waits for the slower of the two calls.
- B. One call returning summary + scores as JSON. Rejected: one malformed reply loses both, and JSON mode makes the spoken prose stiffer.
- C. Separate `/api/scorecard` fetched by the page after the summary. Rejected for now: extra route, loading state, and ended-session retention for a quick panel.

## Design
**Server**
- `/api/end` runs the existing summary (`respond(session, END_INSTRUCTION)`) and a new `ai.chat(scoringMessages)` concurrently. Response: `{coachText, audio, scorecard}`.
- The scoring call gets its own system prompt (strict grader, JSON only) and the interview as a plain transcript labelled `Interviewer:` / `Candidate:`. The original system prompt, the "Please begin the interview." kickoff and `END_INSTRUCTION` are left out. It doesn't add to session history.
- If the candidate gave no answers, skip the scoring call and return `scorecard: null`.
- Parse tolerantly: take the first `{…}` block from the reply, `JSON.parse`, then validate and normalise. Any failure (call error, bad JSON, wrong shape) gives `scorecard: null` and a server warning. It never fails the request.
- Normalised shape:
  ```
  {
    overall: number,                // mean of rubric scores, 1 decimal, computed server-side
    rubric: [{ name, score, note }], // exactly: Correctness, Depth, Communication, Structure
    topics: [{ name, score, note }], // only topics actually covered; may be empty
    focusAreas: string[]            // 1–3 items
  }
  ```
  Scores are whole numbers 1–5 (clamped and rounded). Notes are trimmed and capped at about 160 characters.
- Same model as the interview (`INWORLD_LLM_MODEL`).

**Frontend**
- After the feedback bubble, append a scorecard card to the transcript panel and scroll to it. If `scorecard` is null, show a one-line note instead: "Scorecard unavailable" (or "Answer at least one question to get a scorecard" when no answers were given).

```
┌ Scorecard ─────────────────────── 3.5 / 5 ┐
│ Correctness    ████░  4  Solid on hashing… │
│ Depth          ███░░  3  Missed trade-offs │
│ Communication  ████░  4  Clear and paced   │
│ Structure      ███░░  3  Jumped to code    │
│ Topics                                     │
│  System Design ███░░  3  …                 │
│  Graphs        ████░  4  …                 │
│ Focus next                                 │
│  • Caching strategies and invalidation     │
│  • State complexity out loud               │
└────────────────────────────────────────────┘
```

## Left to the builder
Exact wording of the scoring prompt, visual styling of the bars, and how the frontend tells "no answers" apart from "scoring failed". For example, the server could return `scorecard: null` together with a `scorecardNote` string.
