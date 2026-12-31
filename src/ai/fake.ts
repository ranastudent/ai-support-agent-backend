import { createHash } from 'node:crypto';
import type { AnswerModel, Tool, ToolCall, Turn } from './answers.js';
import { EMBEDDING_DIMENSIONS, type EmbeddingProvider } from './embeddings.js';
import type { PictureReader } from './look.js';
import type { Transcriber } from './transcribe.js';

/** Free and offline, for tests and development. Texts that share words get similar vectors. */
export function createFakeEmbeddings(): EmbeddingProvider {
  return {
    model: 'fake',
    embedDocuments: (_title, texts) => Promise.resolve(texts.map(embed)),
    embedQuestions: (texts) => Promise.resolve(texts.map(embed)),
  };
}

/** Reads the words after `fake:` in the bytes, so that a test can choose what was said. */
export function createFakeTranscriber(): Transcriber {
  return {
    name: 'fake',
    transcribe({ bytes }) {
      const [, words] = /fake:(.*)$/su.exec(bytes.toString('utf8')) ?? [];
      return Promise.resolve(words ?? 'Can I return my shoes?');
    },
  };
}

/** Reads the words after `fake:` in the bytes. */
export function createFakePictureReader(): PictureReader {
  return {
    name: 'fake',
    describe({ bytes }) {
      const [, words] = /fake:(.*)$/su.exec(bytes.toString('utf8')) ?? [];
      return Promise.resolve(words ?? 'A clay cup');
    },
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

/**
 * Repeats the line of a passage that shares the most words with the question. It uses the other
 * tools when the message has a word such as "order" or "broken".
 */
export function createFakeAnswers(): AnswerModel {
  return {
    name: 'fake',
    ask({ turns, tools }) {
      const call = readOrderResult(turns.at(-1)) ?? choose(readRequest(turns.at(-1)), tools);
      return Promise.resolve({ calls: [call], native: null, inputTokens: 0, outputTokens: 0 });
    },
  };
}

function choose({ passages, message }: ReturnType<typeof readRequest>, tools: Tool[]): ToolCall {
  if (/^(hi|hello|thanks)\b/i.test(message)) {
    const text = 'Hello! How can I help you?';
    return { name: 'submit_answer', input: { kind: 'conversation', text, sources: [] } };
  }
  if (/\b(broken|damaged)\b/i.test(message)) {
    return { name: 'open_ticket', input: { summary: message } };
  }
  if (/\bmy order\b/i.test(message) && tools.some(({ name }) => name === 'check_order_status')) {
    const [number] = /[A-Z]+-\d+/i.exec(message) ?? [];
    return { name: 'check_order_status', input: { order_number: number } };
  }

  if (/\bbuy\b/i.test(message) && tools.some(({ name }) => name === 'start_order')) {
    const names = passages.at(-1)?.text.match(/^.+(?=: \d+ taka)/gm) ?? [];
    const items = names
      .filter((name) => message.toLowerCase().includes(name.toLowerCase()))
      .map((product) => ({ product, quantity: Number(/\d+/.exec(message)?.[0] ?? 1) }));
    return { name: 'start_order', input: { items } };
  }

  const asked = new Set(readWords(message).filter((word) => word.length > 3));
  const [best] = passages
    .flatMap(({ id, text }) => text.split('\n').map((line) => ({ id, line })))
    .map(({ id, line }) => ({
      id,
      line,
      shared: readWords(line).filter((word) => asked.has(word)).length,
    }))
    .sort((a, b) => b.shared - a.shared);
  if (!best || best.shared === 0) {
    return { name: 'hand_over', input: { reason: 'not_in_documents' } };
  }
  return answerWith(best.id, best.line);
}

const answerWith = (passage: string, line: string): ToolCall => ({
  name: 'submit_answer',
  input: { kind: 'facts', text: line, sources: [{ passage, quote: line }] },
});

function readOrderResult(turn: Turn | undefined): ToolCall | null {
  if (turn?.role !== 'results') return null;
  const [order] = (turn.results[0]?.result.passages ?? []) as { id: string; text: string }[];
  return order ? answerWith(order.id, order.text.split('\n')[1] ?? '') : null;
}

function readRequest(turn: Turn | undefined) {
  const text = turn?.role === 'customer' ? turn.text : '{}';
  const request = JSON.parse(text) as {
    passages?: { id: string; text: string }[];
    message?: string;
  };
  return { passages: request.passages ?? [], message: request.message ?? '' };
}
