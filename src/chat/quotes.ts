/** Shorter pieces, such as "30", are in almost every text and prove nothing. */
const MIN_LENGTH = 8;

/** Models often change these signs when they copy a text. The words must be the same. */
function normalize(text: string): string {
  return text
    .normalize('NFC')
    .replace(/[‘’‚`´]/g, "'")
    .replace(/[“”„«»]/g, '"')
    .replace(/[‐‑‒–—−]/g, '-')
    .replace(/[*_#|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** Does the passage really contain this quote? */
export function isQuoteFrom(quote: string, passage: string): boolean {
  const wanted = normalize(quote);
  const text = normalize(passage);
  return text.includes(wanted) && (wanted.length >= MIN_LENGTH || wanted === text);
}
