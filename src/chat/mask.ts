const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;
/** Nine or more digits of any script, with the usual separators between them. */
const LONG_NUMBER = /(?<![\p{L}\p{N}]-?)\+?\(?\p{Nd}(?:[\s().-]{0,2}\p{Nd}){8,}(?![\p{L}\p{N}])/gu;

/**
 * Hides emails and phone numbers before a text goes to the AI service. It also catches card
 * numbers. It cannot recognise names or addresses.
 */
export function maskPersonalData(text: string): string {
  return text.replace(EMAIL, '[email]').replace(LONG_NUMBER, '[number]');
}
