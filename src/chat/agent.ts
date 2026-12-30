import { setTimeout as sleep } from 'node:timers/promises';
import type { Logger } from 'pino';
import type { AnswerModel, ToolCall, Turn } from '../ai/answers.js';
import { AiError } from '../ai/error.js';
import type { HandoverReason } from '../generated/prisma/client.js';
import { maskPersonalData } from './mask.js';
import {
  handOverSchema,
  passageId,
  submitAnswerSchema,
  TOOLS,
  writeRules,
  writeTurns,
  type HistoryMessage,
} from './prompt.js';
import { isQuoteFrom } from './quotes.js';
import type { FoundPassage, Search } from './search.js';

export type Source = { document: string; page: number | null; quote: string };

export type Reply = {
  text: string;
  sources: Source[];
  outcome: 'answered' | 'conversation' | 'handover';
  handoverReason: HandoverReason | null;
  model: string;
  inputTokens: number;
  outputTokens: number;
  topSimilarity: number | null;
};

type Question = {
  tenantId: string;
  businessName: string;
  message: string;
  /** Oldest first, without the new message. */
  history: HistoryMessage[];
};

const MAX_ROUNDS = 3;
/** The browser waits for 60 seconds. */
const DEADLINE_MS = 45_000;
const RETRY_AFTER_MS = 1_000;
/** A reply without a source must be too short to hide a claim. */
const MAX_CONVERSATION_LENGTH = 300;

type Decision =
  | { outcome: 'answered' | 'conversation'; text: string; sources: Source[] }
  | { outcome: 'handover'; reason: HandoverReason }
  /** Sent back to the model, which then gets another try. */
  | { outcome: 'rejected'; problem: string };

/**
 * Answers one message of a customer from the documents of one business. It does not know which
 * channel the message came from. It never throws because of the AI service: a person takes over.
 */
export function createAgent(search: Search, model: AnswerModel, logger: Logger) {
  return async function reply(question: Question): Promise<Reply> {
    const { tenantId, businessName, message, history } = question;
    const signal = AbortSignal.timeout(DEADLINE_MS);
    const usage = { model: model.name, inputTokens: 0, outputTokens: 0 };
    let passages: FoundPassage[] = [];

    const finish = (decision: Exclude<Decision, { outcome: 'rejected' }>): Reply => {
      const details = { ...usage, topSimilarity: passages[0]?.similarity ?? null };
      if (decision.outcome !== 'handover') return { ...decision, handoverReason: null, ...details };
      const { outcome, reason } = decision;
      const text = handoverText(reason, message);
      return { outcome, text, sources: [], handoverReason: reason, ...details };
    };

    try {
      const previous = history.findLast(({ role }) => role === 'customer')?.text;
      passages = await retryOnce(signal, () =>
        search(tenantId, maskPersonalData(message), previous && maskPersonalData(previous), signal),
      );
      const rules = writeRules(businessName);
      const turns: Turn[] = writeTurns(history, message, passages);

      for (let round = 1; round <= MAX_ROUNDS; round++) {
        const answer = await retryOnce(signal, () =>
          model.ask({ rules, turns, tools: TOOLS, signal }),
        );
        usage.inputTokens += answer.inputTokens;
        usage.outputTokens += answer.outputTokens;
        const [call] = answer.calls;
        // The model refused, or a safety filter stopped it. Asking again would not help.
        if (!call) break;

        const decision = decide(call, passages);
        if (decision.outcome !== 'rejected') return finish(decision);
        logger.info({ round, problem: decision.problem }, 'Answer rejected');
        turns.push(
          { role: 'calls', calls: answer.calls, native: answer.native },
          {
            role: 'results',
            results: answer.calls.map((rejected) => ({
              call: rejected,
              result: { error: decision.problem },
            })),
          },
        );
      }
      return finish({ outcome: 'handover', reason: 'not_supported' });
    } catch (error) {
      if (!(error instanceof AiError)) throw error;
      logger.warn({ reason: error.message }, 'The AI service could not answer');
      return finish({ outcome: 'handover', reason: 'ai_unavailable' });
    }
  };
}

export type Agent = ReturnType<typeof createAgent>;

function decide(call: ToolCall, passages: FoundPassage[]): Decision {
  if (call.name === 'hand_over') {
    const input = handOverSchema.safeParse(call.input);
    return { outcome: 'handover', reason: input.data?.reason ?? 'not_in_documents' };
  }
  if (call.name !== 'submit_answer') return reject('This tool does not exist.');
  const input = submitAnswerSchema.safeParse(call.input);
  if (!input.success) return reject('The input does not match the description of the tool.');

  const { kind, text } = input.data;
  if (kind === 'conversation') {
    const holdsFacts = text.length > MAX_CONVERSATION_LENGTH || /\p{Nd}/u.test(text);
    if (holdsFacts) return reject('This reply contains facts. Use kind "facts" with sources.');
    return { outcome: 'conversation', text, sources: [] };
  }

  if (input.data.sources.length === 0) {
    return reject('A fact needs a source. If the passages do not contain it, call hand_over.');
  }
  const sources: Source[] = [];
  for (const { passage: id, quote } of input.data.sources) {
    const passage = passages.find((_, index) => passageId(index) === id.trim());
    if (!passage || !isQuoteFrom(quote, passage.text)) {
      return reject(
        `The quote ${JSON.stringify(quote)} is not in passage ${JSON.stringify(id)}. Copy at least a few words exactly. If the passages do not contain the answer, call hand_over.`,
      );
    }
    const source = { document: passage.document, page: passage.page, quote };
    const known = sources.some(
      (other) => other.quote === quote && other.document === source.document,
    );
    if (!known) sources.push(source);
  }
  return { outcome: 'answered', text, sources };
}

const reject = (problem: string): Decision => ({ outcome: 'rejected', problem });

/** A short failure should not reach the customer. */
async function retryOnce<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    const canRetry = error instanceof AiError && error.temporary && !signal.aborted;
    // A limit does not end within a second.
    if (!canRetry || error.retryAfterMs !== undefined) throw error;
    await sleep(RETRY_AFTER_MS);
    return work();
  }
}

/** Written by hand, so that a handover never contains a claim of the model. */
const HANDOVER_TEXTS = {
  en: {
    asked_for_human: 'Of course. I have passed this conversation to the team.',
    ai_unavailable: 'I cannot answer right now, so I have passed your question to the team.',
    unknown: 'I am not sure about this, so I have passed your question to the team.',
  },
  bn: {
    asked_for_human: 'অবশ্যই। আমি এই কথোপকথনটি টিমের কাছে পাঠিয়ে দিয়েছি।',
    ai_unavailable: 'আমি এই মুহূর্তে উত্তর দিতে পারছি না, তাই আপনার প্রশ্নটি টিমের কাছে পাঠিয়ে দিয়েছি।',
    unknown: 'এ বিষয়ে আমি নিশ্চিত নই, তাই আপনার প্রশ্নটি টিমের কাছে পাঠিয়ে দিয়েছি।',
  },
};

function handoverText(reason: HandoverReason, message: string): string {
  const texts = HANDOVER_TEXTS[/\p{Script=Bengali}/u.test(message) ? 'bn' : 'en'];
  return reason in texts ? texts[reason as keyof typeof texts] : texts.unknown;
}
