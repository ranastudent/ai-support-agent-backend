import type { Logger } from 'pino';
import { AiError } from '../ai/error.js';
import type { Picture, PictureReader } from '../ai/look.js';
import type { Database } from '../db/client.js';
import type { TenantTransaction } from '../db/tenant.js';
import type { Language } from '../lib/language.js';
import { chatProblem } from './problems.js';

/** The browser makes every picture smaller than this before it sends it. */
export const MAX_PICTURE_BYTES = 1_500_000;
const MAX_DESCRIPTION_LENGTH = 600;

/** Turns a picture into words, or tells the customer why that is not possible. */
export type Look = (bytes: Buffer, language: Language) => Promise<Picture & { text: string }>;

export function createLook(readers: PictureReader[], logger: Logger): Look {
  return async (bytes, language) => {
    const mimeType = readPictureType(bytes);
    if (!mimeType) throw chatProblem('picture_wrong_type');
    const picture = { bytes, mimeType };
    for (const { name, describe } of readers) {
      const startedAt = Date.now();
      try {
        const seen = await describe(picture, language, new AbortController().signal);
        logger.info(
          { model: name, bytes: bytes.length, durationMs: Date.now() - startedAt },
          'Picture described',
        );
        // One line, so that nothing in the picture can look like another part of the message.
        const text = [...seen.replaceAll('\0', '').replace(/\s+/g, ' ').trim()]
          .slice(0, MAX_DESCRIPTION_LENGTH)
          .join('');
        if (text === '') throw chatProblem('picture_unclear');
        return { ...picture, text };
      } catch (error) {
        if (!(error instanceof AiError)) throw error;
        logger.warn({ model: name, reason: error.message }, 'Picture model failed');
      }
    }
    throw chatProblem('picture_unavailable');
  };
}

const LABELS = { en: 'Picture', bn: 'ছবি' };
const HAS_PICTURE = /^\[(?:Picture|ছবি): .*\]$/m;

/** The message of the customer, with what the picture shows on a line of its own. */
export const writePicture = (caption: string, description: string, language: Language): string =>
  `${caption}\n[${LABELS[language]}: ${description}]`.trim();

export const hasPicture = (text: string): boolean => HAS_PICTURE.test(text);

/**
 * Told by the first bytes. The type that the browser names is not used, because the picture is
 * later sent to the owner with this type.
 */
export function readPictureType(bytes: Buffer): string | null {
  const ascii = (start: number, end: number) => bytes.toString('latin1', start, end);
  if (bytes.length < 12) return null;
  if (bytes.readUIntBE(0, 3) === 0xffd8ff) return 'image/jpeg';
  if (bytes.readUInt32BE(0) === 0x89504e47) return 'image/png';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/** The conversation must match too, so a customer sees only their own pictures. */
export async function readPicture(
  tx: TenantTransaction,
  conversationId: string,
  messageId: string,
): Promise<Picture> {
  const picture = await tx.picture.findFirst({
    where: { messageId, message: { conversationId } },
  });
  if (!picture) throw chatProblem('picture_not_found');
  return { bytes: Buffer.from(picture.image), mimeType: picture.mimeType };
}

/** Removes the pictures of all businesses that are older than 30 days. */
export async function deleteOldPictures(db: Pick<Database, '$executeRaw'>): Promise<void> {
  await db.$executeRaw`SELECT delete_old_pictures()`;
}
