import { z } from 'zod';
import { EMBEDDING_DIMENSIONS, type EmbeddingProvider } from './embeddings.js';
import { AiError } from './error.js';
import { askGemini } from './gemini-request.js';

const MODEL = 'gemini-embedding-2';
/** A document can wait. A customer cannot. */
const DOCUMENTS_TIMEOUT_MS = 30_000;
const QUESTIONS_TIMEOUT_MS = 8_000;

const answerSchema = z.object({
  embeddings: z.array(z.object({ values: z.array(z.number()).length(EMBEDDING_DIMENSIONS) })),
});

export function createGeminiEmbeddings(apiKey: string): EmbeddingProvider {
  async function embed(texts: string[], signal: AbortSignal, timeoutMs: number) {
    // One request per text. Several parts in one request would become a single vector.
    const requests = texts.map((text) => ({
      model: `models/${MODEL}`,
      content: { parts: [{ text }] },
      embedContentConfig: { outputDimensionality: EMBEDDING_DIMENSIONS },
    }));
    const body = await askGemini({
      apiKey,
      model: MODEL,
      method: 'batchEmbedContents',
      body: { requests },
      signal,
      timeoutMs,
    });
    const answer = answerSchema.safeParse(body);
    if (!answer.success || answer.data.embeddings.length !== texts.length) {
      throw new AiError('Gemini sent an unexpected answer', false);
    }
    return answer.data.embeddings.map(({ values }) => values);
  }

  // Google describes these prefixes for documents and questions of this model.
  return {
    model: MODEL,
    embedDocuments: (title, texts, signal) =>
      embed(
        texts.map((text) => `title: ${title} | text: ${text}`),
        signal,
        DOCUMENTS_TIMEOUT_MS,
      ),
    embedQuestions: (texts, signal) =>
      embed(
        texts.map((text) => `task: question answering | query: ${text}`),
        signal,
        QUESTIONS_TIMEOUT_MS,
      ),
  };
}
