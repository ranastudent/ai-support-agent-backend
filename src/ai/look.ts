import type { Language } from '../lib/language.js';
import type { Recording } from './transcribe.js';

/** The bytes of a picture and their type. */
export type Picture = Recording;

/** What helps to understand the picture. */
export type Scene = {
  /** Of the description. */
  language: Language;
  /** The names of what the shop sells. */
  products: string[];
};

/** Says in words what a picture shows. Throws an `AiError`. */
export type PictureReader = {
  name: string;
  describe: (picture: Picture, scene: Scene, signal: AbortSignal) => Promise<string>;
};
