import { z } from 'zod';
import { EMBEDDING_DIMENSIONS, EmbeddingError, type EmbeddingProvider } from './embeddings.js';

const MODEL = 'gemini-embedding-2';
const URL = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:batchEmbedContents`;
const TIMEOUT_MS = 30_000;

const answerSchema = z.object({
  embeddings: z.array(z.object({ values: z.array(z.number()).length(EMBEDDING_DIMENSIONS) })),
});
const errorSchema = z.object({
  error: z.object({
    status: z
      .string()
      .regex(/^[A-Z_]+$/)
      .optional()
      .catch(undefined),
    details: z.array(z.object({ retryDelay: z.string().optional() })).catch([]),
  }),
});

export function createGeminiEmbeddings(apiKey: string): EmbeddingProvider {
  return {
    model: MODEL,
    async embedDocuments(title, texts, signal) {
      // One request per text. Several parts in one request would become a single vector.
      const requests = texts.map((text) => ({
        model: `models/${MODEL}`,
        content: { parts: [{ text: `title: ${title} | text: ${text}` }] },
        embedContentConfig: { outputDimensionality: EMBEDDING_DIMENSIONS },
      }));

      let response: Response;
      let body: unknown;
      try {
        response = await fetch(URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: JSON.stringify({ requests }),
          signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
        });
        body = parseJson(await response.text());
      } catch {
        throw new EmbeddingError('Gemini did not answer', true);
      }
      if (!response.ok) throw refusal(response, body);

      const answer = answerSchema.safeParse(body);
      if (!answer.success || answer.data.embeddings.length !== texts.length) {
        throw new EmbeddingError('Gemini sent an unexpected answer', false);
      }
      return answer.data.embeddings.map(({ values }) => values);
    },
  };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function refusal({ status, headers }: Response, body: unknown): EmbeddingError {
  const error = errorSchema.safeParse(body).data?.error;
  // Google can also name the delay in the body, such as "34s".
  const delay = error?.details.find((detail) => detail.retryDelay)?.retryDelay;
  return new EmbeddingError(
    `Gemini answered ${status} ${error?.status ?? ''}`.trim(),
    status === 408 || status === 429 || status >= 500,
    readRetryAfter(headers.get('retry-after')) ?? readSeconds(delay?.replace(/s$/, '')),
  );
}

/** The header holds either seconds or a date. */
function readRetryAfter(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = readSeconds(value);
  if (seconds !== undefined) return seconds;
  const wait = Date.parse(value) - Date.now();
  return wait > 0 ? wait : undefined;
}

function readSeconds(value: string | undefined): number | undefined {
  return value && /^\d+(\.\d+)?$/.test(value) ? Number(value) * 1000 : undefined;
}
