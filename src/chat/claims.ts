import { toLatinDigits } from '../lib/contact.js';

const LINK_OR_EMAIL =
  /(?:https?:\/\/|www\.)\S+|[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+|(?<![\p{L}\p{N}])[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|info|shop|store|xyz|io|co|bd)(?![\p{L}\p{N}])\S*/giu;
/** Small numbers can be counted or reworded, such as "3 to 5 days". Prices and phones cannot. */
const LONG_NUMBER = /\d(?:[\s,.-]?\d){2,}/g;

const clean = (text: string) => toLatinDigits(text.normalize('NFKC')).toLowerCase();
const joinDigits = (text: string) => text.replace(/(?<=\d)[\s,.-]+(?=\d)/g, '');

/**
 * Finds a link, an email or a long number in an answer that is in none of the texts it is based
 * on. A real quote below an answer does not prove the rest of the answer.
 */
export function findUnprovenClaim(answer: string, basedOn: string[]): string | null {
  const known = clean(basedOn.join('\n'));
  const knownDigits = joinDigits(known);
  const text = clean(answer);

  for (const [match] of text.matchAll(LINK_OR_EMAIL)) {
    const link = match.replace(/[.,;:!?)\]'"।]+$/, '');
    if (!known.includes(link)) return link;
  }
  for (const [match] of text.matchAll(LONG_NUMBER)) {
    // "250.00" and "250" are the same amount.
    const [whole = match] = match.split(/\.0+$/);
    if (!knownDigits.includes(joinDigits(whole))) return match;
  }
  return null;
}
