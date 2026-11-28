import { randomUUID } from 'node:crypto';
import { buildSystemPrompt } from './coach.js';

export function createSessionStore() {
  const sessions = new Map();
  return {
    create({ topics, level, mode }) {
      const session = {
        id: randomUUID(),
        topics,
        level,
        mode,
        messages: [{ role: 'system', content: buildSystemPrompt({ topics, level, mode }) }],
      };
      sessions.set(session.id, session);
      return session;
    },
    get(id) {
      return sessions.get(id);
    },
  };
}
