import express from 'express';
import { fileURLToPath } from 'node:url';
import {
  ANSWER_LIMITS,
  END_INSTRUCTION,
  INTERVIEW_MODES,
  KICKOFF_MESSAGE,
  nudgePhrase,
  stripNudge,
  parseAnswerSeconds,
  toSpeech,
  withAnswerTime,
} from './coach.js';
import { createSessionStore } from './sessions.js';
import { buildScoringMessages, parseScorecard } from './scorecard.js';
import { createSentenceSplitter } from './sentences.js';

const PUBLIC_DIR = fileURLToPath(new URL('../public', import.meta.url));
const NOT_FOUND = 'Session not found — start a new interview.';
const EMPTY_TRANSCRIPT = "Didn't catch that — try again.";
const EMPTY_REPLY = 'The coach returned an empty reply — try again.';

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Coach responses stream as newline-delimited JSON events:
//   {type:'session', sessionId, limits:{soft,hard}} | {type:'user', text}   (first, route-specific)
//   {type:'text', delta}                               (coach text as generated)
//   {type:'audio', data}                               (base64 MP3, one per sentence, in order)
//   {type:'nudge', data}                               (session only: time-up clip, before done)
//   {type:'done', coachText, ...extras}                (terminal)
//   {type:'error', status, error}                      (terminal)
// Validation failures (400/404/422, STT errors) happen before the stream
// starts and are returned as plain JSON with that status.
export function createApp({ ai, sessions = createSessionStore(), scoringTimeoutMs = 20000, nudgeTimeoutMs = 5000 }) {
  const app = express();
  // Synthesis is faster than playback, so a few parallel TTS calls keep ahead
  // of the speaker without bursting the API (and tripping rate limits).
  const ttsLimit = createLimiter(3);

  // Stream the coach's reply to `userContent`: text deltas as they arrive and
  // one MP3 clip per completed sentence. TTS for each sentence starts as soon
  // as the sentence ends, and clips are emitted strictly in order.
  // On LLM failure the user message is rolled back so history stays consistent.
  async function streamReply(session, userContent, emit) {
    session.messages.push({ role: 'user', content: userContent });
    const splitter = createSentenceSplitter();
    let failed = false;
    let audioChain = Promise.resolve();
    const speakInOrder = (sentence) => {
      const text = toSpeech(sentence);
      const clip = ttsLimit(() => ai.speak(text))
        .catch(() => ttsLimit(() => ai.speak(text)))
        .catch((err) => {
          console.warn('TTS failed twice for a sentence, skipping it:', err.message);
          return null;
        });
      audioChain = audioChain
        .then(() => clip)
        .then((data) => {
          if (data && !failed) emit({ type: 'audio', data });
        });
    };

    let text = '';
    try {
      for await (const delta of ai.chatStream(session.messages.slice())) {
        text += delta;
        emit({ type: 'text', delta });
        splitter.push(delta).forEach(speakInOrder);
      }
      if (!text.trim()) throw new Error(EMPTY_REPLY);
    } catch (err) {
      failed = true;
      session.messages.pop();
      throw new HttpError(502, err.message);
    }
    splitter.flush().forEach(speakInOrder);
    const coachText = text.trim();
    session.messages.push({ role: 'assistant', content: coachText });
    await audioChain;
    return coachText;
  }

  function requireSession(id) {
    const session = typeof id === 'string' ? sessions.get(id) : undefined;
    if (!session) throw new HttpError(404, NOT_FOUND);
    return session;
  }

  // `prepare` validates the request and may throw an HttpError, which is sent
  // as plain JSON. It returns `run(emit)`, whose result becomes the done event.
  const streamed = (prepare) => async (req, res) => {
    let run;
    try {
      run = await prepare(req);
    } catch (err) {
      const status = err.status ?? 500;
      if (status >= 500) console.error(err);
      res.status(status).json({ error: err.message });
      return;
    }
    res.status(200);
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.flushHeaders();
    const emit = (event) => {
      if (!res.writableEnded && !res.destroyed) res.write(`${JSON.stringify(event)}\n`);
    };
    try {
      emit({ type: 'done', ...(await run(emit)) });
    } catch (err) {
      const status = err.status ?? 500;
      if (status >= 500) console.error(err.message);
      emit({ type: 'error', status, error: err.message });
    } finally {
      res.end();
    }
  };

  // The stored (and LLM-visible) answer carries an [Answer time] note; the
  // transcript shown to the user gets the clean text.
  const turn = (session, userText, answerSeconds) => async (emit) => {
    emit({ type: 'user', text: userText });
    return { coachText: await streamReply(session, withAnswerTime(userText, answerSeconds), emit) };
  };

  app.post(
    '/api/session',
    express.json(),
    streamed(async (req) => {
      const { topics, level, mode } = req.body ?? {};
      const cleanTopics = Array.isArray(topics)
        ? topics.filter((t) => typeof t === 'string' && t.trim()).map((t) => t.trim())
        : [];
      if (cleanTopics.length === 0) throw new HttpError(400, 'Pick at least one topic.');
      const cleanMode = Object.hasOwn(INTERVIEW_MODES, mode) ? mode : INTERVIEW_MODES.coaching;
      const session = sessions.create({
        topics: cleanTopics,
        level: level === 'mid' ? 'mid' : 'junior',
        mode: cleanMode,
      });
      return async (emit) => {
        emit({ type: 'session', sessionId: session.id, limits: ANSWER_LIMITS[cleanMode] });
        // The time-up interruption is synthesised alongside the greeting so it
        // can play instantly later. It never fails or stalls the session.
        const nudge = Promise.resolve()
          .then(() => ai.speak(nudgePhrase(cleanMode)))
          .catch((err) => {
            console.warn('Nudge synthesis failed:', err.message);
            return null;
          });
        const coachText = await streamReply(session, KICKOFF_MESSAGE, emit);
        const nudgeClip = await withTimeout(nudge, nudgeTimeoutMs, 'Nudge synthesis');
        if (nudgeClip) emit({ type: 'nudge', data: nudgeClip });
        return { coachText };
      };
    }),
  );

  app.post(
    '/api/turn',
    express.raw({ type: '*/*', limit: '15mb' }),
    streamed(async (req) => {
      const session = requireSession(req.query.sessionId);
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw new HttpError(422, EMPTY_TRANSCRIPT);
      let userText;
      try {
        userText = await ai.transcribe(req.body);
      } catch (err) {
        throw new HttpError(502, err.message);
      }
      userText = stripNudge(userText ?? '', session.mode);
      if (!userText) throw new HttpError(422, EMPTY_TRANSCRIPT);
      return turn(session, userText, parseAnswerSeconds(req.query.answerSeconds));
    }),
  );

  app.post(
    '/api/text-turn',
    express.json(),
    streamed(async (req) => {
      const { sessionId, text, answerSeconds } = req.body ?? {};
      const session = requireSession(sessionId);
      const userText = typeof text === 'string' ? text.trim() : '';
      if (!userText) throw new HttpError(400, 'Type an answer first.');
      return turn(session, userText, parseAnswerSeconds(answerSeconds));
    }),
  );

  app.post(
    '/api/end',
    express.json(),
    streamed(async (req) => {
      const session = requireSession(req.body?.sessionId);
      return async (emit) => {
        // Build before streamReply() pushes END_INSTRUCTION into history.
        const scoringMessages = buildScoringMessages(session);
        const scoring = scoringMessages
          ? ai.chat(scoringMessages).then(
              (text) => parseScorecard(text, session.topics),
              (err) => {
                console.warn('Scorecard failed:', err.message);
                return null;
              },
            )
          : Promise.resolve(null);
        const [coachText, scorecard] = await Promise.all([
          streamReply(session, END_INSTRUCTION, emit),
          withTimeout(scoring, scoringTimeoutMs, 'Scorecard'),
        ]);
        if (scoringMessages && !scorecard) console.warn('Scorecard unavailable: could not parse model reply.');
        const scorecardNote = scorecard
          ? null
          : scoringMessages
            ? 'Scorecard unavailable this time.'
            : 'Answer at least one question to get a scorecard.';
        return { coachText, scorecard, scorecardNote };
      };
    }),
  );

  app.use(express.static(PUBLIC_DIR));
  return app;
}

// Resolve to null if the promise hasn't settled in time, so a stalled side
// task (scoring, nudge synthesis) can never block a session.
function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => {
      console.warn(`${label} timed out after ${ms}ms.`);
      resolve(null);
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Runs at most `max` tasks at once; the rest wait in FIFO order.
function createLimiter(max) {
  let active = 0;
  const waiting = [];
  const next = () => {
    if (active >= max || waiting.length === 0) return;
    active++;
    const { task, resolve, reject } = waiting.shift();
    Promise.resolve()
      .then(task)
      .then(resolve, reject)
      .finally(() => {
        active--;
        next();
      });
  };
  return (task) =>
    new Promise((resolve, reject) => {
      waiting.push({ task, resolve, reject });
      next();
    });
}
