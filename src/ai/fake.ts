import { createHash } from 'node:crypto';
import { EMBEDDING_DIMENSIONS, type EmbeddingProvider } from './embeddings.js';

/** Free and offline, for tests and development. Texts that share words get similar vectors. */
export function createFakeEmbeddings(): EmbeddingProvider {
  return {
    model: 'fake',
    embedDocuments: (_title, texts) => Promise.resolve(texts.map(embed)),
  };
}

function embed(text: string): number[] {
  const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  for (const word of text.toLowerCase().split(/\s+/)) {
    const index = createHash('sha256').update(word).digest().readUInt16BE() % EMBEDDING_DIMENSIONS;
    vector[index] = (vector[index] ?? 0) + 1;
  }
  const length = Math.hypot(...vector);
  return vector.map((value) => value / length);
}
