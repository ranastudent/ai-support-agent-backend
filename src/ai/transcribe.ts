import type { Language } from '../lib/language.js';

export type Recording = { bytes: Buffer; mimeType: string };

/** Writes down what someone says. Empty when there are no words. Throws an `AiError`. */
export type Transcriber = {
  name: string;
  /** `language` is what the customer chose. Other words may still appear in the speech. */
  transcribe: (
    recording: Recording,
    language: Language | undefined,
    signal: AbortSignal,
  ) => Promise<string>;
};
