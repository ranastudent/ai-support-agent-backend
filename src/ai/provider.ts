import type { Env } from '../config/env.js';
import type { AnswerModel } from './answers.js';
import type { EmbeddingProvider } from './embeddings.js';
import { createFakeAnswers, createFakeEmbeddings } from './fake.js';
import { createGeminiAnswers } from './gemini-answers.js';
import { createGeminiEmbeddings } from './gemini-embeddings.js';

/** `answers` holds the models in the order in which they are tried. */
export type AiProvider = { embeddings: EmbeddingProvider; answers: AnswerModel[] };

/** Both are free. Google counts the limits of each model separately. */
const ANSWER_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];

/** Returns null when no provider is set up. */
export function createAiProvider({
  AI_PROVIDER,
  GEMINI_API_KEY: key,
}: Pick<Env, 'AI_PROVIDER' | 'GEMINI_API_KEY'>): AiProvider | null {
  if (AI_PROVIDER === 'fake') {
    return { embeddings: createFakeEmbeddings(), answers: [createFakeAnswers()] };
  }
  if (!key) return null;
  return {
    embeddings: createGeminiEmbeddings(key),
    answers: ANSWER_MODELS.map((model) => createGeminiAnswers(key, model)),
  };
}
