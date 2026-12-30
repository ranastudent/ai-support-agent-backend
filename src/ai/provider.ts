import type { Env } from '../config/env.js';
import type { AnswerModel } from './answers.js';
import type { EmbeddingProvider } from './embeddings.js';
import { createFakeAnswers, createFakeEmbeddings } from './fake.js';
import { createGeminiAnswers } from './gemini-answers.js';
import { createGeminiEmbeddings } from './gemini-embeddings.js';

export type AiProvider = { embeddings: EmbeddingProvider; answers: AnswerModel };

/** Returns null when no provider is set up. */
export function createAiProvider(
  env: Pick<Env, 'AI_PROVIDER' | 'GEMINI_API_KEY'>,
): AiProvider | null {
  if (env.AI_PROVIDER === 'fake') {
    return { embeddings: createFakeEmbeddings(), answers: createFakeAnswers() };
  }
  if (!env.GEMINI_API_KEY) return null;
  return {
    embeddings: createGeminiEmbeddings(env.GEMINI_API_KEY),
    answers: createGeminiAnswers(env.GEMINI_API_KEY),
  };
}
