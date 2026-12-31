import { z } from 'zod';
import { toLatinDigits } from '../lib/contact.js';

/** `৳ 1,250.00`, `1250 taka` and `১২৫০ টাকা` are 1250. Returns the text when it is no amount. */
export function readTaka(cell: string): number | string {
  const text = toLatinDigits(cell.normalize('NFKC'))
    .replace(/^(?:৳|tk\.?|bdt)|(?:৳|\/-|taka|টাকা|tk\.?|bdt)$/gi, '')
    .replace(/[\s,]/g, '');
  return /^\d+(?:\.0+)?$/.test(text) ? Number(text) : cell;
}

/** A spreadsheet turns 01712345678 into the number 1712345678. This gives the zero back. */
export function readPhone(cell: string): string {
  const text = toLatinDigits(cell.normalize('NFKC')).trim();
  return /^1[3-9]\d{8}$/.test(text) ? `0${text}` : text;
}

/** In Bangladesh the day comes first: 05/01/2027 is the 5th of January. Null when it is no day. */
export function readDay(cell: string): string | null {
  const text = toLatinDigits(cell.normalize('NFKC')).trim();
  const [, first = '', month = '', last = ''] =
    /^(\d{1,4})[-/.](\d{1,2})[-/.](\d{1,4})(?: \d{1,2}:\d{2}(?::\d{2})?)?$/.exec(text) ?? [];
  const [year, day] = first.length === 4 ? [first, last] : [last, first];
  const iso = `${year.length === 2 ? `20${year}` : year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  return z.iso.date().safeParse(iso).data ?? null;
}

const same = (cell: string) => cell.normalize('NFC').toLowerCase().trim();

/** Finds the value that one of the words stands for. */
export const readWord = <T>(cell: string, words: readonly (readonly [T, readonly string[]])[]) =>
  words.find(([, names]) => names.some((name) => name === same(cell)))?.[0];

const YES = ['yes', 'y', 'true', 'in stock', 'available', 'হ্যাঁ', 'আছে'];
const NO = ['no', 'n', 'false', 'sold out', 'out of stock', 'না', 'নেই', 'শেষ'];

/** A number is how many are left. */
export function readInStock(cell: string): boolean | undefined {
  const number = toLatinDigits(cell);
  if (/^\d+$/.test(number)) return Number(number) > 0;
  return readWord(cell, [
    [true, YES.map(same)],
    [false, NO.map(same)],
  ]);
}
