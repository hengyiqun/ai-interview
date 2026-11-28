import express from 'express';
import { fileURLToPath } from 'node:url';
import { END_INSTRUCTION, INTERVIEW_MODES, KICKOFF_MESSAGE, toSpeech } from './coach.js';
import { createSessionStore } from './sessions.js';
import { buildScoringMessages, parseScorecard } from './scorecard.js';

const PUBLIC_DIR = fileURLToPath(new URL('../public', import.meta.url));
const NOT_FOUND = "Session not found — start a new interview.";
const EMPTY_TRANSCRIPT = "Didn't catch that — try again.";

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function createApp({ ai, sessions = createSessionStore(), scoringTimeoutMs = 20000 }) {
  const app = express();

  // Push the user message, get the coach reply, and synthesize speech.
  // On LLM failure the user message is rolled back so history stays consistent.
  async function respond(session, userContent) {
    session.messages.push({ role: 'user', content: userContent });
    let coachText;
    try {
      coachText = (await ai.chat(session.messages))?.trim();
      if (!coachText) throw new Error('The coach returned an empty reply — try again.');
    } catch (err) {
      session.messages.pop();
      throw new HttpError(502, err.message);
    }
    session.messages.push({ role: 'assistant', content: coachText });
    let audio = null;
    try {
      audio = await ai.speak(toSpeech(coachText));
    } catch (err) {
      console.warn('TTS failed, continuing with text only:', err.message);
    }
    return { coachText, audio: audio ?? null };
  }

  function requireSession(id) {
    const session = typeof id === 'string' ? sessions.get(id) : undefined;
    if (!session) throw new HttpError(404, NOT_FOUND);
    return session;
  }

  const handle = (fn) => async (req, res) => {
    try {
      res.json(await fn(req));
    } catch (err) {
      const status = err.status ?? 500;
      if (status >= 500) console.error(err);
      res.status(status).json({ error: err.message });
    }
  };

  app.post(
    '/api/session',
    express.json(),
    handle(async (req) => {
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
      return { sessionId: session.id, ...(await respond(session, KICKOFF_MESSAGE)) };
    }),
  );

  app.post(
    '/api/turn',
    express.raw({ type: '*/*', limit: '15mb' }),
    handle(async (req) => {
      const session = requireSession(req.query.sessionId);
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw new HttpError(422, EMPTY_TRANSCRIPT);
      let userText;
      try {
        userText = await ai.transcribe(req.body);
      } catch (err) {
        throw new HttpError(502, err.message);
      }
      if (!userText?.trim()) throw new HttpError(422, EMPTY_TRANSCRIPT);
      return { userText, ...(await respond(session, userText)) };
    }),
  );

  app.post(
    '/api/text-turn',
    express.json(),
    handle(async (req) => {
      const { sessionId, text } = req.body ?? {};
      const session = requireSession(sessionId);
      const userText = typeof text === 'string' ? text.trim() : '';
      if (!userText) throw new HttpError(400, 'Type an answer first.');
      return { userText, ...(await respond(session, userText)) };
    }),
  );

  app.post(
    '/api/end',
    express.json(),
    handle(async (req) => {
      const session = requireSession(req.body?.sessionId);
      // Build before respond() pushes END_INSTRUCTION into history.
      const scoringMessages = buildScoringMessages(session);
      const summary = respond(session, END_INSTRUCTION);
      const scoring = scoringMessages
        ? ai.chat(scoringMessages).then(
            (text) => parseScorecard(text, session.topics),
            (err) => {
              console.warn('Scorecard failed:', err.message);
              return null;
            },
          )
        : Promise.resolve(null);
      const [reply, scorecard] = await Promise.all([summary, withTimeout(scoring, scoringTimeoutMs)]);
      if (scoringMessages && !scorecard) console.warn('Scorecard unavailable: could not parse model reply.');
      const scorecardNote = scorecard
        ? null
        : scoringMessages
          ? 'Scorecard unavailable this time.'
          : 'Answer at least one question to get a scorecard.';
      return { ...reply, scorecard, scorecardNote };
    }),
  );

  app.use(express.static(PUBLIC_DIR));
  return app;
}

// Resolve to null if the promise hasn't settled in time, so a stalled
// scoring call can never block the end of a session.
function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => {
      console.warn(`Scorecard timed out after ${ms}ms.`);
      resolve(null);
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
