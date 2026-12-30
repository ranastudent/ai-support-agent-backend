import type { Env } from '../config/env.js';
import type { AnswerModel } from './answers.js';
import type { EmbeddingProvider } from './embeddings.js';
import { createFakeAnswers, createFakeEmbeddings, createFakeTranscriber } from './fake.js';
import { createGeminiAnswers } from './gemini-answers.js';
import { createGeminiEmbeddings } from './gemini-embeddings.js';
import { createGeminiListener, createGeminiTranscriber } from './gemini-transcribe.js';
import type { Transcriber } from './transcribe.js';

/** `answers` and `transcribers` hold the models in the order in which they are tried. */
export type AiProvider = {
  embeddings: EmbeddingProvider;
  answers: AnswerModel[];
  transcribers: Transcriber[];
};

/** Returns null when no provider is set up. */
export function createAiProvider({
  AI_PROVIDER,
  GEMINI_API_KEY: key,
  ANSWER_MODELS,
}: Pick<Env, 'AI_PROVIDER' | 'GEMINI_API_KEY' | 'ANSWER_MODELS'>): AiProvider | null {
  if (AI_PROVIDER === 'fake') {
    return {
      embeddings: createFakeEmbeddings(),
      answers: [createFakeAnswers()],
      transcribers: [createFakeTranscriber()],
    };
  }
  if (!key) return null;
  return {
    embeddings: createGeminiEmbeddings(key),
    answers: ANSWER_MODELS.map((model) => createGeminiAnswers(key, model)),
    transcribers: [createGeminiTranscriber(key), createGeminiListener(key)],
  };
}
