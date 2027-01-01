/** The languages of the texts that are written by hand. The model can answer in others too. */
export type Language = 'en' | 'bn';

/** True when the reply is mostly in the other script. Names and brands may stay as they are. */
export function isOtherScript(message: string, reply: string): boolean {
  const bengali = reply.match(/\p{Script=Bengali}/gu)?.length ?? 0;
  const latin = reply.match(/\p{Script=Latin}/gu)?.length ?? 0;
  return languageOf(message) === 'bn' ? bengali === 0 && latin > 0 : bengali > latin;
}

export function languageOf(text: string): Language {
  return /\p{Script=Bengali}/u.test(text) ? 'bn' : 'en';
}

const OTHER_SCRIPTS = [
  ...['Hangul', 'Han', 'Hiragana', 'Katakana', 'Thai', 'Arabic', 'Hebrew', 'Cyrillic', 'Georgian'],
  ...['Armenian', 'Devanagari', 'Gurmukhi', 'Gujarati', 'Oriya', 'Tamil', 'Telugu', 'Kannada'],
  ...['Malayalam', 'Sinhala', 'Myanmar', 'Khmer', 'Lao', 'Tibetan', 'Ethiopic'],
].map((name) => new RegExp(`\\p{Script=${name}}+`, 'u'));

/**
 * Small models sometimes put a letter of another language into a word, such as "প্রিন트". Returns
 * such letters, unless the customer or the documents use the same script.
 */
export function findStrayLetters(reply: string, known: string[]): string | null {
  for (const script of OTHER_SCRIPTS) {
    const found = script.exec(reply)?.[0];
    if (found && !known.some((text) => script.test(text))) return found;
  }
  return null;
}
