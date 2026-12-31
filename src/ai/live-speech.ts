import type { Language } from '../lib/language.js';

/** What a browser needs to send its sound straight to the AI service for a short time. */
export type LiveSession = {
  /** Holds a key that works once. */
  url: string;
  /** The first message on the connection. */
  setup: Record<string, unknown>;
};

/** Opens sessions in which words appear while someone speaks. Throws an `AiError`. */
export type LiveSpeech = (
  language: Language | undefined,
  signal: AbortSignal,
) => Promise<LiveSession>;
