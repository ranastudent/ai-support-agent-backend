/** The languages of the texts that are written by hand. The model can answer in others too. */
export type Language = 'en' | 'bn';

/** True when the reply is mostly in the other script. Names and brands may stay as they are. */
export function isOtherScript(message: string, reply: string): boolean {
  const bengali = reply.match(/\p{Script=Bengali}/gu)?.length ?? 0;
  const latin = reply.match(/\p{Script=Latin}/gu)?.length ?? 0;
  return languageOf(message) === 'bn' ? bengali === 0 && latin > 0 : bengali > latin;
}

export function languageOf(text: string): Language {
  return /\p{Script=Bengali}/u.test(text) ? 'bn' : 'en';
}
