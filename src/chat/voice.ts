import type { Logger } from 'pino';
import { AiError } from '../ai/error.js';
import type { LiveSession, LiveSpeech } from '../ai/live-speech.js';
import type { Recording, Transcriber } from '../ai/transcribe.js';
import { languageOf, type Language } from '../lib/language.js';
import { chatProblem } from './problems.js';

/** A minute of speech needs 0.2 MB in most browsers and just below 1 MB in the others. */
export const MAX_VOICE_BYTES = 1_000_000;
/** The same limit as for a typed message. */
const MAX_TRANSCRIPT_LENGTH = 1000;

/** Opens a session in which the words appear while the customer speaks. */
export type OpenLive = (language?: Language) => Promise<LiveSession>;

export function createOpenLive(live: LiveSpeech, logger: Logger): OpenLive {
  return async (language) => {
    try {
      return await live(language, new AbortController().signal);
    } catch (error) {
      if (!(error instanceof AiError)) throw error;
      logger.warn({ reason: error.message }, 'Live voice failed');
      throw chatProblem('voice_unavailable');
    }
  };
}

/** Turns a recording into text, or tells the customer why that is not possible. */
export type Listen = (bytes: Buffer, language?: Language) => Promise<Recording & { text: string }>;

export function createListen(transcribers: Transcriber[], logger: Logger): Listen {
  return async (bytes, language) => {
    const mimeType = readAudioType(bytes);
    if (!mimeType) throw chatProblem('voice_wrong_type');
    const recording = { bytes, mimeType };
    /** Bengali that a model wrote in Latin letters. Used when no model does better. */
    let latin: string | null = null;
    for (const { name, transcribe } of transcribers) {
      const startedAt = Date.now();
      try {
        const spoken = await transcribe(recording, language, new AbortController().signal);
        logger.info(
          { model: name, bytes: bytes.length, durationMs: Date.now() - startedAt },
          'Voice transcribed',
        );
        // Postgres cannot store the NUL character.
        const text = [...spoken.replaceAll('\0', '').trim()].slice(0, MAX_TRANSCRIPT_LENGTH);
        if (text.length === 0) {
          if (latin) break;
          throw chatProblem('voice_unclear');
        }
        const written = text.join('');
        if (language !== 'bn' || languageOf(written) === 'bn') {
          return { ...recording, text: written };
        }
        latin ??= written;
      } catch (error) {
        if (!(error instanceof AiError)) throw error;
        logger.warn({ model: name, reason: error.message }, 'Voice model failed');
      }
    }
    if (latin) return { ...recording, text: latin };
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
