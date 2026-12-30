import type { Env } from '../config/env.js';
import type { EmbeddingProvider } from './embeddings.js';
import { createFakeEmbeddings } from './fake.js';
import { createGeminiEmbeddings } from './gemini.js';

/** Returns null when no provider is set up. */
export function createEmbeddings(
  env: Pick<Env, 'AI_PROVIDER' | 'GEMINI_API_KEY'>,
): EmbeddingProvider | null {
  if (env.AI_PROVIDER === 'fake') return createFakeEmbeddings();
  return env.GEMINI_API_KEY ? createGeminiEmbeddings(env.GEMINI_API_KEY) : null;
}
