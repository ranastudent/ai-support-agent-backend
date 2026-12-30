import { describe, expect, it } from 'vitest';
import { extractPassages } from '../../src/documents/extract.js';
import { readFilename } from '../../src/documents/file.js';
import { countTokens, createPassages, MAX_TOKENS } from '../../src/documents/passages.js';
import type { DocumentType } from '../../src/generated/prisma/client.js';
import { createPdf } from '../pdf.js';

const read = (type: DocumentType, content: string | Buffer) =>
  extractPassages(type, typeof content === 'string' ? Buffer.from(content) : content);
const texts = async (type: DocumentType, content: string) =>
  (await read(type, content)).passages.map((passage) => passage.text);
const problem = (code: string) => expect.objectContaining({ code }) as Error;

describe('readFilename', () => {
  it.each([
    ['menu.pdf', 'pdf'],
    ['Prices.CSV', 'csv'],
    ['faq.txt', 'text'],
    ['a.md', 'markdown'],
    ['প্রশ্ন ও উত্তর.markdown', 'markdown'],
  ])('finds the type of %s', (filename, type) => {
    expect(readFilename(filename)).toEqual({ filename, type });
  });

  it.each(['photo.png', 'pdf', '.pdf', 'menu.pdf.exe', ''])('refuses %j', (name) => {
    expect(() => readFilename(name)).toThrow(problem('unsupported_type'));
  });

  it('removes folders, control characters and marks that hide the extension', () => {
    expect(readFilename('C:\\files\\my\u0007 menu\u202E.pdf').filename).toBe('my menu.pdf');
    expect(readFilename('../../etc/a.txt').filename).toBe('a.txt');
  });

  it('shortens a long name but keeps its extension', () => {
    const { filename } = readFilename(`${'ক'.repeat(500)}.pdf`);
    expect(filename).toHaveLength(120);
    expect(filename).toMatch(/\.pdf$/);
  });
});

describe('createPassages', () => {
  const passagesOf = (text: string) => createPassages([{ page: null, text }]);

  it('keeps short paragraphs together and splits between long ones', () => {
    expect(passagesOf('One.\n\nTwo.').map(({ text }) => text)).toEqual(['One.\n\nTwo.']);
    const long = 'word '.repeat(200).trim();
    expect(passagesOf(`${long}\n\n${long}`).map(({ text }) => text)).toEqual([long, long]);
  });

  it('splits a long Bengali paragraph after a sentence', () => {
    const sentence = 'আমাদের দোকান প্রতিদিন সকাল নয়টা থেকে রাত দশটা পর্যন্ত খোলা থাকে।';
    const passages = passagesOf(Array<string>(40).fill(sentence).join(' '));
    expect(passages.length).toBeGreaterThan(1);
    for (const { text } of passages) expect(text).toMatch(/^আমাদের.*।$/s);
  });

  it('never makes a passage that is too long, and loses no text', () => {
    const text = `${'x'.repeat(5000)} ${'শব্দ '.repeat(1000)}`;
    const passages = passagesOf(text);
    for (const passage of passages)
      expect(countTokens(passage.text)).toBeLessThanOrEqual(MAX_TOKENS);
    const joined = passages.map((passage) => passage.text).join('');
    expect(joined.replace(/\s/g, '')).toBe(text.replace(/\s/g, ''));
  });

  it('counts more tokens for scripts other than Latin', () => {
    expect(countTokens('ক'.repeat(100))).toBeGreaterThan(countTokens('a'.repeat(100)));
  });

  it('refuses more than 300 passages', () => {
    const paragraphs = (count: number) => Array(count).fill('word '.repeat(200)).join('\n\n');
    expect(passagesOf(paragraphs(300))).toHaveLength(300);
    expect(() => passagesOf(paragraphs(301))).toThrow(problem('too_much_text'));
    expect(() => passagesOf('word '.repeat(200_000))).toThrow(problem('too_much_text'));
  });
});

describe('text files', () => {
  it('reads UTF-8 with a byte order mark and Windows line breaks', async () => {
    expect(await texts('text', '\uFEFFHello\r\nপৃথিবী')).toEqual(['Hello\nপৃথিবী']);
  });

  it.each([
    ['nothing', Buffer.alloc(0), 'empty_file'],
    ['only spaces', Buffer.from(' \n '), 'empty_file'],
    ['UTF-16', Buffer.from('\uFEFFhello', 'utf16le'), 'text_not_readable'],
    ['a NUL character', Buffer.from('a\0b'), 'text_not_readable'],
    ['far too much text', Buffer.alloc(3_000_000, 'a '), 'too_much_text'],
  ])('refuses %s', async (_name, content, code) => {
    await expect(read('text', content)).rejects.toMatchObject({ code });
  });
});

describe('CSV files', () => {
  it('turns each row into lines with the column names', async () => {
    const csv = 'name,price,note\nLatte,220,"hot, or\niced"\nচা,30,\n';
    expect(await texts('csv', csv)).toEqual([
      'name: Latte\nprice: 220\nnote: hot, or iced\n\nname: চা\nprice: 30',
    ]);
  });

  it.each([';', '\t'])('understands %j between the columns', async (delimiter) => {
    const csv = `name${delimiter}price${delimiter}\nTea${delimiter}1,5${delimiter}\n`;
    expect(await texts('csv', csv)).toEqual(['name: Tea\nprice: 1,5']);
  });

  it('never splits a row', async () => {
    const rows = Array.from({ length: 30 }, (_, i) => `item ${i},${'word '.repeat(60).trim()}`);
    const passages = await texts('csv', `name,details\n${rows.join('\n')}`);
    expect(passages.length).toBeGreaterThan(1);
    const count = (text: string, column: string) => text.split(`${column}: `).length - 1;
    for (const text of passages) expect(count(text, 'name')).toBe(count(text, 'details'));
    expect(passages.reduce((sum, text) => sum + count(text, 'name'), 0)).toBe(30);
  });

  it.each([
    ['only a header', 'name,price', 'csv_no_rows'],
    ['a column without a name', 'name,,price\na,b,c', 'csv_header'],
    ['two columns with one name', 'name,name\na,b', 'csv_header'],
    ['a row that is too long', 'name,price\na,1,extra', 'csv_damaged'],
    ['an open quote', 'name,price\n"a,1', 'csv_damaged'],
  ])('refuses %s', async (_name, csv, code) => {
    await expect(read('csv', csv)).rejects.toMatchObject({ code });
  });
});

describe('PDF files', () => {
  it('keeps the page number of each passage', async () => {
    const pdf = createPdf(['Open from nine to ten.', '', 'Delivery is free.']);
    const { pageCount, passages } = await read('pdf', pdf);
    expect(pageCount).toBe(3);
    expect(passages.map(({ page, text }) => [page, text])).toEqual([
      [1, 'Open from nine to ten.'],
      [3, 'Delivery is free.'],
    ]);
  });

  it.each([
    ['a scan', createPdf(['', ' . ']), 'pdf_no_text'],
    ['a password', createPdf(['secret'], { locked: true }), 'pdf_password'],
    ['101 pages', createPdf(Array<string>(101).fill('x')), 'pdf_too_many_pages'],
    ['another kind of file', Buffer.from('hello'), 'pdf_damaged'],
    ['a broken file', Buffer.from('%PDF-1.4\nbroken'), 'pdf_damaged'],
  ])('refuses %s', async (_name, content, code) => {
    await expect(read('pdf', content)).rejects.toMatchObject({ code });
  });

  it('stops a small file that unpacks to a huge one, and then reads the next', async () => {
    const bomb = createPdf(['x'], { extra: () => Buffer.alloc(40_000_000, 'BT (a) Tj ET ') });
    expect(bomb.length).toBeLessThan(1_000_000);
    const [first, second] = await Promise.allSettled([
      read('pdf', bomb),
      read('pdf', createPdf(['Still works'])),
    ]);
    expect(first).toMatchObject({ reason: { code: 'pdf_too_complex' } });
    expect(second).toMatchObject({ value: { pageCount: 1 } });
    // A slow computer reaches the time limit of 30 seconds instead of the memory limit.
  }, 60_000);
});
