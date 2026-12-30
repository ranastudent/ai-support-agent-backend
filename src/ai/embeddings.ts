/** The database column has this fixed length. */
export const EMBEDDING_DIMENSIONS = 768;

export type EmbeddingProvider = {
  /** Vectors of different models cannot be compared, so the name is stored with each one. */
  model: string;
  /** Returns one vector per text, in the same order. Throws an `EmbeddingError`. */
  embedDocuments: (title: string, texts: string[], signal: AbortSignal) => Promise<number[][]>;
};

export class EmbeddingError extends Error {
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
