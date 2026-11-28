import { randomUUID } from 'node:crypto';
import { buildSystemPrompt } from './coach.js';

export function createSessionStore() {
  const sessions = new Map();
  return {
    create({ topics, level }) {
      const session = {
        id: randomUUID(),
        topics,
        level,
        messages: [{ role: 'system', content: buildSystemPrompt({ topics, level }) }],
      };
      sessions.set(session.id, session);
      return session;
    },
    get(id) {
      return sessions.get(id);
    },
  };
}
