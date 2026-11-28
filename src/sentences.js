// Splits streamed LLM text into speakable sentences as soon as each one ends.
// A sentence ends at . ! or ? (plus any closing quotes/brackets) followed by
// whitespace, or at a line break. Requiring the whitespace means "3.5" and
// "node.js" never split, at the cost of waiting for the next delta.
const BOUNDARY = /[.!?]+["'”’)\]]*(?=\s)|\n/g;
const SPEAKABLE = /[\p{L}\p{N}]/u;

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
