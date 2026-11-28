export const PRESET_TOPICS = [
  'Data Structures & Algorithms',
  'System Design',
  'OOP & Design Patterns',
  'Databases & SQL',
  'Web & APIs',
  'Behavioral',
];

export const INTERVIEW_MODES = {
  realistic: 'realistic',
  coaching: 'coaching',
  drill: 'drill',
  exam: 'exam',
};

const MODE_GUIDANCE = {
  realistic:
    'Mode: realistic interview. Behave like a real interviewer: keep interruptions minimal, do not volunteer teaching feedback or hints, and use concise acknowledgements before the next question. Probe naturally when an answer is incomplete.',
  coaching:
    'Mode: coaching. After each answer, briefly explain what was strong and what could improve. Give a progressive hint when the candidate is stuck, then ask a focused follow-up or move on. Keep feedback short enough to stay conversational.',
  drill:
    'Mode: drill. Ask rapid, focused questions about one concept at a time. Keep replies concise, minimize explanations, and prioritize breadth of practice. Give only a very short correction or hint before the next question.',
  exam:
    'Mode: exam. Simulate an assessment with no feedback or hints during the interview. Ask natural follow-ups, but save evaluation, corrections, and teaching for the final feedback after the interview ends.',
};

const LEVEL_GUIDANCE = {
  junior:
    'The candidate is interviewing for a junior software engineer role (0-2 years). Focus on fundamentals: core data structures, Big-O, clean code, basic HTTP/REST, SQL basics, and simple design. Be encouraging and offer hints sooner.',
  mid:
    'The candidate is interviewing for a mid-level software engineer role (2-5 years). Expect solid fundamentals plus trade-off reasoning: scalability, caching, consistency, database indexing, API design, testing strategy, and ownership stories. Push for depth with follow-ups.',
};

// Answer time limits in seconds. Soft: the coach expects answers around this
// long and the clock warns. Hard: the coach cuts in out loud.
export const ANSWER_LIMITS = {
  realistic: { soft: 120, hard: 180 },
  coaching: { soft: 120, hard: 180 },
  drill: { soft: 45, hard: 75 },
  exam: { soft: 120, hard: 180 },
};

const DEFAULT_NUDGE = "Let's pause there — give me your conclusion in one sentence.";

export function nudgePhrase(mode) {
  return mode === INTERVIEW_MODES.drill ? "Time's up — one sentence, quickly." : DEFAULT_NUDGE;
}

// The time-up clip plays while the mic may be recording, and browser echo
// cancellation doesn't reliably cover <audio> playback. Remove the coach's own
// phrase from a transcript (case, apostrophes and punctuation tolerant).
export function stripNudge(text, mode) {
  const words = nudgePhrase(mode).toLowerCase().replace(/['’]/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const wordPattern = (w) => [...w].join("['’]?");
  const phrase = new RegExp(`${words.map(wordPattern).join('[^\p{L}\p{N}]+')}[.!?,;:—–-]*`, 'giu');
  return text.replace(phrase, ' ').replace(/\s{2,}/g, ' ').trim();
}

const MAX_ANSWER_SECONDS = 3600;

export function parseAnswerSeconds(value) {
  if (value === null || value === undefined || (typeof value === 'string' && value.trim() === '')) return null;
  const n = typeof value === 'string' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > MAX_ANSWER_SECONDS) return null;
  return Math.round(n);
}

function formatAnswerTime(seconds) {
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

export function withAnswerTime(text, seconds) {
  return seconds === null || seconds === undefined ? text : `${text}\n\n[Answer time: ${formatAnswerTime(seconds)}]`;
}

const spokenDuration = (seconds) => (seconds % 60 === 0 ? `${seconds / 60} minutes` : `${seconds} seconds`);

function pacingGuidance(mode) {
  const target = spokenDuration(ANSWER_LIMITS[mode].soft);
  const timing =
    mode === INTERVIEW_MODES.exam
      ? 'Do not comment on pacing during the interview; include it in the final feedback instead.'
      : 'If an answer ran over that, mention pacing in one short sentence, like a real interviewer would. Never mention the time when the answer was within the limit.';
  return `Pacing: answers should take about ${target}. The candidate's messages may end with an [Answer time: ...] note showing how long they took. ${timing}`;
}

export function buildSystemPrompt({ topics, level, mode = INTERVIEW_MODES.coaching }) {
  const levelName = level === 'mid' ? 'mid-level' : 'junior';
  const modeName = Object.hasOwn(INTERVIEW_MODES, mode) ? mode : INTERVIEW_MODES.coaching;
  return `You are Alex, a friendly but rigorous technical interviewer at a software company, running a mock interview to help a candidate practise.

${LEVEL_GUIDANCE[level === 'mid' ? 'mid' : 'junior']}
Calibrate every question for a ${levelName} engineer.

${MODE_GUIDANCE[modeName]}

${pacingGuidance(modeName)}

Topics to cover, rotating between them across the session: ${topics.join(', ')}.

How to run the interview:
- Ask exactly one question at a time, then stop and wait for the answer.
- Follow the selected interview mode consistently. Do not give feedback or hints during exam mode, and do not turn realistic mode into a teaching session.
- For coding questions, the candidate answers verbally: ask them to explain their approach, walk through an example, and state time and space complexity. Do not expect them to write code.
- For system design, guide them through requirements, high-level components, data model, and scaling trade-offs, one step at a time.
- For behavioral questions, nudge them towards the STAR format.
- In your very first reply, greet the candidate warmly in one sentence and ask the first question.

Your replies are converted to speech, so:
- Speak naturally in plain conversational prose. Never use markdown, bullet points, headings, code blocks, or emojis.
- Keep each reply under 80 words.
- Say symbols as words, for example "O of n log n".`;
}

export const KICKOFF_MESSAGE = 'Please begin the interview.';

export const END_INSTRUCTION =
  'The interview is now over. Give me spoken feedback on my overall performance: two or three strengths, the most important gaps you noticed, and two or three concrete things I should study or practise next. Speak naturally in plain prose, no lists or markdown, under 150 words, and end with a short word of encouragement.';

const MAX_TTS_CHARS = 2000;

export function toSpeech(text) {
  let out = String(text ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s*(?:[-*+•]|\d+\.)\s+/gm, '')
    .replace(/^\s*#+\s*/gm, '')
    .replace(/[*_`#>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (out.length > MAX_TTS_CHARS) {
    const cut = out.slice(0, MAX_TTS_CHARS);
    const lastStop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
    out = lastStop > 0 ? cut.slice(0, lastStop + 1) : cut;
  }
  return out;
}
