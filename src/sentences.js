// Splits streamed LLM text into speakable sentences as soon as each one ends.
// A sentence ends at . ! or ? (plus any closing quotes/brackets) followed by
// whitespace, or at a line break. Requiring the whitespace means "3.5" and
// "node.js" never split, at the cost of waiting for the next delta.
// A lone "." is not a boundary after a common abbreviation ("vs.", "e.g."),
// a single letter ("J. R. R."), a bare list number ("1."), or when the next
// word starts lowercase, so speech isn't chopped into odd fragments.
const BOUNDARY = /[.!?]+["'”’)\]]*(?=\s)|\n/g;
const SPEAKABLE = /[\p{L}\p{N}]/u;
const ABBREVIATIONS = new Set([
  'vs', 'e.g', 'i.e', 'etc', 'approx', 'mr', 'mrs', 'ms', 'dr', 'prof', 'st', 'jr', 'sr', 'no', 'fig', 'cf', 'ca',
]);

// true = boundary, false = not a boundary, null = can't tell until more text arrives
function isBoundary(buffer, start, match) {
  if (match[0] === '\n' || /[!?]/.test(match[0]) || match[0].startsWith('..')) return true;
  const word = (buffer.slice(start, match.index).match(/(\S+)$/)?.[1] ?? '').replace(/^["'“‘(\[]+/, '');
  if (ABBREVIATIONS.has(word.toLowerCase()) || /^\p{L}$/u.test(word) || /^\d+$/.test(word)) return false;
  const next = buffer.slice(match.index + match[0].length).match(/\S/);
  if (!next) return null;
  return !/\p{Ll}/u.test(next[0]);
}

export function createSentenceSplitter() {
  let buffer = '';

  const clean = (parts) => parts.map((p) => p.trim()).filter((p) => SPEAKABLE.test(p));

  return {
    push(delta) {
      buffer += delta;
      const parts = [];
      let start = 0;
      BOUNDARY.lastIndex = 0;
      for (let m; (m = BOUNDARY.exec(buffer)); ) {
        const verdict = isBoundary(buffer, start, m);
        if (verdict === null) break;
        if (!verdict) continue;
        const end = m.index + m[0].length;
        parts.push(buffer.slice(start, end));
        start = end;
      }
      buffer = buffer.slice(start);
      return clean(parts);
    },
    flush() {
      const rest = buffer;
      buffer = '';
      return clean([rest]);
    },
  };
}
