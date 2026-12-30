import type { Logger } from 'pino';
import { AiError } from '../ai/error.js';
import type { Recording, Transcriber } from '../ai/transcribe.js';
import { chatProblem } from './problems.js';

/** A minute of speech needs 0.2 MB in most browsers and just below 1 MB in the others. */
export const MAX_VOICE_BYTES = 1_000_000;
/** The same limit as for a typed message. */
const MAX_TRANSCRIPT_LENGTH = 1000;

/** Turns a recording into text, or tells the customer why that is not possible. */
export type Listen = (bytes: Buffer) => Promise<Recording & { text: string }>;

export function createListen(transcribers: Transcriber[], logger: Logger): Listen {
  return async (bytes) => {
    const mimeType = readAudioType(bytes);
    if (!mimeType) throw chatProblem('voice_wrong_type');
    const recording = { bytes, mimeType };
    for (const { name, transcribe } of transcribers) {
      const startedAt = Date.now();
      try {
        const spoken = await transcribe(recording, new AbortController().signal);
        logger.info(
          { model: name, bytes: bytes.length, durationMs: Date.now() - startedAt },
          'Voice transcribed',
        );
        // Postgres cannot store the NUL character.
        const text = [...spoken.replaceAll('\0', '').trim()].slice(0, MAX_TRANSCRIPT_LENGTH);
        if (text.length === 0) throw chatProblem('voice_unclear');
        return { ...recording, text: text.join('') };
      } catch (error) {
        if (!(error instanceof AiError)) throw error;
        logger.warn({ model: name, reason: error.message }, 'Voice model failed');
      }
    }
    throw chatProblem('voice_unavailable');
  };
}

/**
 * What browsers record, told by the first bytes. The type that the browser names is not used,
 * because the recording is later sent to the owner with this type.
 */
export function readAudioType(bytes: Buffer): string | null {
  const ascii = (start: number, end: number) => bytes.toString('latin1', start, end);
  if (bytes.length < 12) return null;
  if (bytes.readUInt32BE(0) === 0x1a45dfa3) return 'audio/webm';
  if (ascii(4, 8) === 'ftyp') return 'audio/mp4';
  if (ascii(0, 4) === 'OggS') return 'audio/ogg';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE') return 'audio/wav';
  return null;
}
