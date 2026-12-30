import { HttpError } from '../http/errors.js';

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_PAGES = 100;
export const MAX_PASSAGES = 300;
export const MAX_DOCUMENTS = 20;

/** Everything that can go wrong with documents, as the owner reads it. */
const PROBLEMS = {
  unsupported_type: [415, 'Upload a PDF, TXT, Markdown (.md) or CSV file.'],
  file_too_large: [413, 'This file is larger than 10 MB.'],
  empty_file: [422, 'This file is empty.'],
  text_not_readable: [422, 'This file is not plain text. Save it as UTF-8 and try again.'],
  too_much_text: [422, 'This file has too much text. Split it into smaller files.'],
  pdf_no_text: [422, 'This PDF has no text. It may be a scan, which cannot be read yet.'],
  pdf_password: [422, 'This PDF is protected by a password. Remove the password and try again.'],
  pdf_damaged: [422, 'This PDF is damaged or is not a PDF.'],
  pdf_too_many_pages: [422, `This PDF has more than ${MAX_PAGES} pages. Split it into parts.`],
  pdf_too_complex: [422, 'This PDF is too complex to read. Try a simpler version of it.'],
  csv_no_rows: [422, 'This CSV needs a first row with column names and at least one more row.'],
  csv_header: [422, 'Every column in the first row of a CSV needs its own name.'],
  csv_damaged: [422, 'This CSV is damaged. Check its quotes, and that no row has extra cells.'],
  already_uploaded: [409, 'This file is already in your documents.'],
  document_limit: [409, `You can have ${MAX_DOCUMENTS} documents. Delete one first.`],
  document_not_found: [404, 'This document does not exist.'],
  document_not_failed: [409, 'Only a failed document can be tried again.'],
  documents_unavailable: [503, 'Documents cannot be processed at the moment.'],
  uploads_busy: [503, 'Other files are being uploaded right now. Try again in a minute.'],
} as const satisfies Record<string, readonly [number, string]>;

export function problem(code: keyof typeof PROBLEMS): HttpError {
  const [status, message] = PROBLEMS[code];
  return new HttpError(status, code, message);
}

/** The codes for a file that cannot be used, for the API description. */
export const unusableFileCodes = Object.entries(PROBLEMS)
  .filter(([, [status]]) => status === 422)
  .map(([code]) => `\`${code}\``)
  .join(', ');
