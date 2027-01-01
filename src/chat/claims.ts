import { toLatinDigits } from '../lib/contact.js';

const LINK_OR_EMAIL =
  /(?:https?:\/\/|www\.)\S+|[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+|(?<![\p{L}\p{N}])[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|info|shop|store|xyz|io|co|bd)(?![\p{L}\p{N}])\S*/giu;
/** Small numbers can be counted or reworded, such as "3 to 5 days". Prices and phones cannot. */
const LONG_NUMBER = /\d(?:[\s,.-]?\d){2,}/g;

const clean = (text: string) => toLatinDigits(text.normalize('NFKC')).toLowerCase();
const joinDigits = (text: string) => text.replace(/(?<=\d)[\s,.-]+(?=\d)/g, '');

/**
 * Finds a link, an email or a long number in an answer that is in none of the texts it is based
 * on. A real quote below an answer does not prove the rest of the answer. A number may also be
 * calculated from numbers in the quotes, such as the total of two prices.
 */
export function findUnprovenClaim(
  answer: string,
  basedOn: string[],
  quotes: string[] = [],
): string | null {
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
    const number = joinDigits(whole);
    if (!knownDigits.includes(number) && !isCalculated(Number(number), quotes)) return match;
  }
  return null;
}

const PERCENT = /(\d+) ?(?:%|percent|শতাংশ|পারসেন্ট)/g;
const HALF = /\bhalf\b|অর্ধেক/;

/**
 * Finds a percentage that is neither in the quotes nor in the message. A wrong discount or refund
 * is costly, and other passages can contain the same number with another meaning.
 */
export function findUnprovenPercent(
  answer: string,
  quotes: string[],
  message: string,
): string | null {
  const known = clean([...quotes, message].join('\n'));
  const numbers = new Set(known.match(/\d+/g));
  if (HALF.test(known)) numbers.add('50');
  for (const [match, number = ''] of clean(answer).matchAll(PERCENT)) {
    if (!numbers.has(number)) return match;
  }
  return null;
}

const MAX_PIECES = 10;
const MAX_NUMBERS = 12;

/** Looks for up to ten pieces of one price, plus up to two other prices, with or without a discount. */
function isCalculated(result: number, quotes: string[]): boolean {
  const text = joinDigits(clean(quotes.join('\n')));
  const read = (pattern: RegExp) =>
    [...new Set([...text.matchAll(pattern)].map(([, digits]) => Number(digits)))].slice(
      0,
      MAX_NUMBERS,
    );
  const percents = read(PERCENT).filter((percent) => percent <= 100);
  const shares = [1, ...percents.flatMap((percent) => [percent / 100, 1 - percent / 100])];
  const prices = read(/(\d+)/g);

  return prices.some((price, index) => {
    const others = [0, ...prices.filter((_, other) => other !== index)];
    return others.some((second, position) =>
      [0, ...others.slice(position + 1)].some((third) =>
        shares.some((share) => {
          const pieces = (result / share - second - third) / price;
          const whole = Math.round(pieces);
          return whole >= 1 && whole <= MAX_PIECES && Math.abs(pieces - whole) < 1e-6;
        }),
      ),
    );
  });
}

const SAYS_NO =
  /\bwe (?:\w+ )?(?:only (?:sell|offer)|(?:do not|don['’]t) (?:\w+ )?(?:sell|offer|stock|carry))\b|বিক্রি করি না|বিক্রি হয় না|\bbikri kori na\b/iu;
const PROVES_NO =
  /\b(?:not|no|never|only|cannot|sold out)\b|n['’]t\b|(?<![\p{L}\p{M}])(?:না|নেই|নয়|শুধু)(?![\p{L}\p{M}])/iu;

/** "We do not sell coffee" is a fact too. That no passage names coffee does not prove it. */
export const isUnprovenNo = (text: string, quotes: string[]): boolean =>
  SAYS_NO.test(text) && !quotes.some((quote) => PROVES_NO.test(quote));
