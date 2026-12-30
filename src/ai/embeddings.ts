/** The database column has this fixed length. */
export const EMBEDDING_DIMENSIONS = 768;

/** Both functions return one vector per text, in the same order. They throw an `AiError`. */
export type EmbeddingProvider = {
  /** Vectors of different models cannot be compared, so the name is stored with each one. */
  model: string;
  embedDocuments: (title: string, texts: string[], signal: AbortSignal) => Promise<number[][]>;
  embedQuestions: (texts: string[], signal: AbortSignal) => Promise<number[][]>;
};
