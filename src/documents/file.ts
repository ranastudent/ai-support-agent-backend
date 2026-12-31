import type { DocumentType } from '../generated/prisma/client.js';
import { problem } from './problems.js';

/** An answer that the owner wrote is a document too, but not a file. */
export type FileType = Exclude<DocumentType, 'answer'>;

const TYPES = new Map<string, FileType>([
  ['pdf', 'pdf'],
  ['txt', 'text'],
  ['md', 'markdown'],
  ['markdown', 'markdown'],
  ['csv', 'csv'],
]);
const MAX_LENGTH = 120;

/** The extension decides the type. The content is checked when the file is read. */
export function readFilename(name: string): { filename: string; type: FileType } {
  const clean = (name.split(/[/\\]/).at(-1) ?? '')
    // Control characters, and marks that change the direction of text and so hide an extension.
    .replace(/[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .normalize('NFC');
  const [, base, extension = ''] = /^(.+)\.([a-z]+)$/i.exec(clean) ?? [];
  const type = TYPES.get(extension.toLowerCase());
  if (!type || !base) throw problem('unsupported_type');

  const shortBase = [...base].slice(0, MAX_LENGTH - extension.length - 1).join('');
  return { filename: `${shortBase}.${extension}`, type };
}
