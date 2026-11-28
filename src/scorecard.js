import { END_INSTRUCTION, KICKOFF_MESSAGE } from './coach.js';

const RUBRIC = ['Correctness', 'Depth', 'Communication', 'Structure'];
const MAX_NOTE = 160;
const MAX_FOCUS = 3;

export const SCORING_PROMPT = `You are a strict grader reviewing the transcript of a mock software engineering interview. Grade only the candidate's answers, fairly and specifically.

Reply with JSON only: no prose, no markdown, no code fences. Use exactly this shape:
{"rubric":[{"name":"Correctness","score":1,"note":"..."},{"name":"Depth","score":1,"note":"..."},{"name":"Communication","score":1,"note":"..."},{"name":"Structure","score":1,"note":"..."}],"topics":[{"name":"...","score":1,"note":"..."}],"focusAreas":["..."]}

Rules:
- Scores are whole numbers from 1 (poor) to 5 (excellent), calibrated to the candidate's level.
- Correctness: are the answers technically right? Depth: trade-offs, edge cases, complexity. Communication: clear and concise explanation. Structure: organised approach (for example clarifying requirements first, or STAR for behavioural answers).
- Include a topic only if it was actually discussed, using the topic names given below.
- Each note is one short, specific sentence.
- focusAreas lists one to three concrete things to study or practise next.`;

const isAnswer = (m) => m.role === 'user' && m.content !== KICKOFF_MESSAGE && m.content !== END_INSTRUCTION;

export function buildScoringMessages(session) {
  const turns = session.messages.filter((m) => m.role !== 'system');
  if (!turns.some(isAnswer)) return null;
  const transcript = turns
    .filter((m) => m.role === 'assistant' || isAnswer(m))
    .map((m) => `${m.role === 'assistant' ? 'Interviewer' : 'Candidate'}: ${m.content}`)
    .join('\n\n');
  const level = session.level === 'mid' ? 'mid-level' : 'junior';
  return [
    {
      role: 'system',
      content: `${SCORING_PROMPT}\n\nCandidate level: ${level}.\nTopics chosen for this interview: ${session.topics.join(', ')}.`,
    },
    { role: 'user', content: `Interview transcript:\n\n${transcript}` },
  ];
}

function toScore(value) {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) return null;
  return Math.min(5, Math.max(1, Math.round(n)));
}

const toNote = (note) => String(note ?? '').trim().slice(0, MAX_NOTE);

function scoredItems(items, canonicalNames, { requireAll }) {
  const byName = new Map();
  for (const item of Array.isArray(items) ? items : []) {
    const name = canonicalNames.find((c) => c.toLowerCase() === String(item?.name ?? '').trim().toLowerCase());
    if (!name || byName.has(name)) continue;
    const score = toScore(item.score);
    if (score === null) return null;
    byName.set(name, { name, score, note: toNote(item.note) });
  }
  const ordered = canonicalNames.filter((n) => byName.has(n)).map((n) => byName.get(n));
  if (requireAll && ordered.length !== canonicalNames.length) return null;
  return ordered;
}

export function parseScorecard(text, topics) {
  const raw = String(text ?? '');
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  let data;
  try {
    data = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
  const rubric = scoredItems(data?.rubric, RUBRIC, { requireAll: true });
  const topicScores = scoredItems(data?.topics, topics, { requireAll: false });
  if (!rubric || !topicScores) return null;
  const focusAreas = (Array.isArray(data.focusAreas) ? data.focusAreas : [])
    .filter((f) => typeof f === 'string' && f.trim())
    .map(toNote)
    .slice(0, MAX_FOCUS);
  if (focusAreas.length === 0) return null;
  const mean = rubric.reduce((sum, r) => sum + r.score, 0) / rubric.length;
  return { overall: Math.round(mean * 10) / 10, rubric, topics: topicScores, focusAreas };
}
