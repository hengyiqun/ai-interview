export const PRESET_TOPICS = [
  'Data Structures & Algorithms',
  'System Design',
  'OOP & Design Patterns',
  'Databases & SQL',
  'Web & APIs',
  'Behavioral',
];

const LEVEL_GUIDANCE = {
  junior:
    'The candidate is interviewing for a junior software engineer role (0-2 years). Focus on fundamentals: core data structures, Big-O, clean code, basic HTTP/REST, SQL basics, and simple design. Be encouraging and offer hints sooner.',
  mid:
    'The candidate is interviewing for a mid-level software engineer role (2-5 years). Expect solid fundamentals plus trade-off reasoning: scalability, caching, consistency, database indexing, API design, testing strategy, and ownership stories. Push for depth with follow-ups.',
};

export function buildSystemPrompt({ topics, level }) {
  const levelName = level === 'mid' ? 'mid-level' : 'junior';
  return `You are Alex, a friendly but rigorous technical interviewer at a software company, running a mock interview to help a candidate practise.

${LEVEL_GUIDANCE[level === 'mid' ? 'mid' : 'junior']}
Calibrate every question for a ${levelName} engineer.

Topics to cover, rotating between them across the session: ${topics.join(', ')}.

How to run the interview:
- Ask exactly one question at a time, then stop and wait for the answer.
- After each answer, briefly say what was good and what was missing or could be sharper, then either ask a probing follow-up or move to the next question.
- If the candidate is stuck or asks for help, give a small hint rather than the full answer.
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
