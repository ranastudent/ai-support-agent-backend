import { MAX_PASSAGES, problem } from './problems.js';

/** `page` is null for a file without pages. */
export type Page = { page: number | null; text: string };
export type Passage = Page & { tokenCount: number };

export const MAX_TOKENS = 450;

/**
 * Only an estimate, because the real number needs the tokenizer of the model. English has
 * about four characters per token. Other scripts, such as Bengali, are cut into smaller pieces.
 */
export function countTokens(text: string): number {
  const other = text.match(/[\u0250-\u{10FFFF}]/gu)?.length ?? 0;
  return (text.length - other) / 4 + other / 2;
}

/** From the best place to split to the worst. "।" ends a sentence in Bengali. */
const SPLITS = [
  { at: /\n{2,}/, joiner: '\n\n' },
  { at: /(?<=[.!?।])\s+/, joiner: ' ' },
  { at: /\s+/, joiner: ' ' },
];

/** Splits pages into passages for the search. A passage never spans two pages. */
export function createPassages(pages: Page[]): Passage[] {
  const clean = pages.map(({ page, text }) => ({ page, text: cleanText(text) }));
  // Checked first, so that no time is spent on splitting a huge text.
  const total = clean.reduce((sum, { text }) => sum + countTokens(text), 0);
  if (total > MAX_PASSAGES * MAX_TOKENS) throw problem('too_much_text');

  const passages = clean.flatMap(({ page, text }) =>
    split(text).map((part) => ({ page, text: part, tokenCount: Math.ceil(countTokens(part)) })),
  );
  if (passages.length > MAX_PASSAGES) throw problem('too_much_text');
  return passages;
}

/** Keeps line breaks. Postgres cannot store the NUL character, and the others are noise. */
function cleanText(text: string): string {
  return text
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/[^\P{Cc}\n\t]/gu, '')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function split(text: string, level = 0): string[] {
  if (!text) return [];
  if (countTokens(text) <= MAX_TOKENS) return [text];

  const rule = SPLITS[level];
  if (!rule) return cut(text);
  const parts = text.split(rule.at).flatMap((part) => split(part, level + 1));
  return join(parts, rule.joiner);
}

/** Puts neighbours together again while they fit. */
function join(parts: string[], joiner: string): string[] {
  const result: string[] = [];
  let current: string[] = [];
  let tokens = 0;
  for (const part of parts) {
    const added = countTokens(part);
    if (current.length > 0 && tokens + countTokens(joiner) + added > MAX_TOKENS) {
      result.push(current.join(joiner));
      current = [];
      tokens = 0;
    }
    tokens += added + (current.length > 0 ? countTokens(joiner) : 0);
    current.push(part);
  }
  if (current.length > 0) result.push(current.join(joiner));
  return result;
}

/** For one "word" that is longer than a passage. This size fits every script. */
function cut(text: string): string[] {
  const characters = [...text];
  const parts: string[] = [];
  for (let i = 0; i < characters.length; i += MAX_TOKENS)
    parts.push(characters.slice(i, i + MAX_TOKENS).join(''));
  return parts;
}
