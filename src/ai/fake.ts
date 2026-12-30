import { createHash } from 'node:crypto';
import type { AnswerModel, Turn } from './answers.js';
import { EMBEDDING_DIMENSIONS, type EmbeddingProvider } from './embeddings.js';

/** Free and offline, for tests and development. Texts that share words get similar vectors. */
export function createFakeEmbeddings(): EmbeddingProvider {
  return {
    model: 'fake',
    embedDocuments: (_title, texts) => Promise.resolve(texts.map(embed)),
    embedQuestions: (texts) => Promise.resolve(texts.map(embed)),
  };
}

const readWords = (text: string) => text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];

function embed(text: string): number[] {
  const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  for (const word of readWords(text)) {
    const index = createHash('sha256').update(word).digest().readUInt16BE() % EMBEDDING_DIMENSIONS;
    vector[index] = (vector[index] ?? 0) + 1;
  }
  const length = Math.hypot(...vector) || 1;
  return vector.map((value) => value / length);
}

/** Repeats the line of a passage that shares the most words with the question. */
export function createFakeAnswers(): AnswerModel {
  return {
    name: 'fake',
    ask({ turns }) {
      const { passages, message } = readRequest(turns.at(-1));
      const asked = new Set(readWords(message).filter((word) => word.length > 3));
      const [best] = passages
        .flatMap(({ id, text }) => text.split('\n').map((line) => ({ id, line })))
        .map(({ id, line }) => ({
          id,
          line,
          shared: readWords(line).filter((word) => asked.has(word)).length,
        }))
        .sort((a, b) => b.shared - a.shared);

      let call;
      if (/^(hi|hello|thanks)\b/i.test(message)) {
        call = {
          name: 'submit_answer',
          input: { kind: 'conversation', text: 'Hello! How can I help you?', sources: [] },
        };
      } else if (best && best.shared > 0) {
        const sources = [{ passage: best.id, quote: best.line }];
        call = { name: 'submit_answer', input: { kind: 'facts', text: best.line, sources } };
      } else {
        call = { name: 'hand_over', input: { reason: 'not_in_documents' } };
      }
      return Promise.resolve({ calls: [call], native: null, inputTokens: 0, outputTokens: 0 });
    },
  };
}

function readRequest(turn: Turn | undefined) {
  const text = turn?.role === 'customer' ? turn.text : '{}';
  const request = JSON.parse(text) as {
    passages?: { id: string; text: string }[];
    message?: string;
  };
  return { passages: request.passages ?? [], message: request.message ?? '' };
}
