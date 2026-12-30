/** The AI service could not do its work. */
export class AiError extends Error {
  constructor(
    /** Written for the log. It never contains the provider's own message. */
    message: string,
    /** True when the same request may work later. */
    readonly temporary: boolean,
    readonly retryAfterMs?: number,
  ) {
    super(message);
  }
}
