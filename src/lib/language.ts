/** The languages of the texts that are written by hand. The model can answer in others too. */
export type Language = 'en' | 'bn';

export function languageOf(text: string): Language {
  return /\p{Script=Bengali}/u.test(text) ? 'bn' : 'en';
}
