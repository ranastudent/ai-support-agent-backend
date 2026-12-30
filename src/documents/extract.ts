import type { DocumentType } from '../generated/prisma/client.js';
import { readCsv } from './csv.js';
import { createPassages, type Page, type Passage } from './passages.js';
import { readPdf } from './pdf.js';
import { problem } from './problems.js';

/** Plain text above this size always has too many passages, so it is not even read. */
const MAX_TEXT_BYTES = 2 * 1024 * 1024;

export type Extracted = { pageCount: number | null; passages: Passage[] };

/** Reads an uploaded file. Throws an `HttpError` that tells the owner what is wrong. */
export async function extractPassages(type: DocumentType, bytes: Uint8Array): Promise<Extracted> {
  if (bytes.length === 0) throw problem('empty_file');
  if (type === 'pdf') {
    const pages = await readPdfFile(bytes);
    return { pageCount: pages.length, passages: createPassages(pages) };
  }
  const text = readText(bytes);
  const passages = createPassages([{ page: null, text: type === 'csv' ? readCsv(text) : text }]);
  return { pageCount: null, passages };
}

async function readPdfFile(bytes: Uint8Array): Promise<Page[]> {
  // Some programs write a few bytes before the header.
  const start = Buffer.from(bytes.subarray(0, 1024)).toString('latin1');
  if (!start.includes('%PDF-')) throw problem('pdf_damaged');
  const pages = await readPdf(bytes);
  if (!pages.some(({ text }) => hasWords(text))) throw problem('pdf_no_text');
  return pages;
}

function readText(bytes: Uint8Array): string {
  if (bytes.length > MAX_TEXT_BYTES) throw problem('too_much_text');
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw problem('text_not_readable');
  }
  if (text.includes('\0')) throw problem('text_not_readable');
  if (!hasWords(text)) throw problem('empty_file');
  return text;
}

/** A scan can still contain spaces or dots. */
const hasWords = (text: string) => /[\p{L}\p{N}]/u.test(text);
