import type { Language } from '../lib/language.js';
import type { Recording } from './transcribe.js';

/** The bytes of a picture and their type. */
export type Picture = Recording;

/** Says in words what a picture shows. Throws an `AiError`. */
export type PictureReader = {
  name: string;
  describe: (picture: Picture, language: Language, signal: AbortSignal) => Promise<string>;
};
