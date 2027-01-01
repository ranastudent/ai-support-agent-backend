import { setTimeout as sleep } from 'node:timers/promises';
import type { Logger } from 'pino';
import type { AnswerModel, ToolCall, Turn } from '../ai/answers.js';
import { AiError } from '../ai/error.js';
import type { ChatForm, HandoverReason } from '../generated/prisma/client.js';
import { findStrayLetters, isOtherScript, languageOf } from '../lib/language.js';
import { toOrderNumber } from '../orders/describe.js';
import { canOrder, describeCatalog } from '../shop/purchase.js';
import type { Shop } from '../shop/schemas.js';
import { findUnprovenClaim, findUnprovenPercent, isUnprovenNo } from './claims.js';
import { maskPersonalData } from './mask.js';
import {
  checkOrderSchema,
  getTools,
  handOverSchema,
  openTicketSchema,
  startOrderSchema,
  passageId,
  submitAnswerSchema,
  writeRules,
  writeTurns,
  type HistoryMessage,
} from './prompt.js';
import { hasPicture } from './pictures.js';
import { isQuoteFrom } from './quotes.js';
import type { FoundPassage, Search } from './search.js';
import { getTexts, handoverText } from './texts.js';

export type Source = { document: string; page: number | null; quote: string };

export type UsedTool = { name: string; input: unknown; problem: string | null };

export type Reply = {
  text: string;
  sources: Source[];
  outcome: 'answered' | 'conversation' | 'handover';
  handoverReason: HandoverReason | null;
  form: ChatForm | null;
  formValue: string | null;
  toolCalls: UsedTool[];
  /** Null when no model was asked. */
  model: string | null;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  topSimilarity: number | null;
};

export type ProvenOrder = { number: string; text: string };

export type Question = {
  tenantId: string;
  businessName: string;
  message: string;
  /** Oldest first, without the new message. */
  history: HistoryMessage[];
  orders: {
    /** False when the business has no orders. The model then has no tool for them. */
    available: boolean;
    /** The customer proved in this conversation that these are theirs. */
    proven: ProvenOrder[];
  };
  /** What the business sells in the chat. */
  shop?: Shop | null;
};

const MAX_ROUNDS = 3;
/** How often each model may start. */
const MAX_TURNS = 2;
/** The browser waits for 60 seconds. */
const DEADLINE_MS = 45_000;
const RETRY_AFTER_MS = 1_000;
/** A reply without a source must be too short to hide a claim. */
const MAX_CONVERSATION_LENGTH = 300;
/** A customer does not know what these are. */
const INTERNAL_WORDS = /\bpassages?\b/i;
/** Words of a reply that should have been a handover. */
const HAS_NO_ANSWER =
  /(?:\bnot|n['’]t|\bcannot)\b.{0,25}\b(?:sell|offer|have|know|sure)\b|\bno (?:information|details)\b|তথ্য নেই|জানা নেই|জানি না|বিক্রি করি না/iu;

type Result = Pick<Reply, 'text' | 'sources' | 'outcome' | 'handoverReason' | 'form' | 'formValue'>;

type Decision =
  | { type: 'finish'; result: Result }
  /** The model gets this back and continues. */
  | { type: 'continue'; output: Record<string, unknown> }
  | { type: 'reject'; problem: string };

/**
 * Answers one message of a customer from the documents of one business. It does not know which
 * channel the message came from. It never throws because of the AI service: a person takes over.
 *
 * When a model fails, the next one starts from the beginning. That is safe, because no tool
 * changes anything. When all are busy, each gets a second chance.
 */
export function createAgent(search: Search, models: AnswerModel[], logger: Logger) {
  return async function reply(question: Question): Promise<Reply> {
    const { tenantId, businessName, message, history, orders, shop = null } = question;
    const sentPicture = [message, ...history.map(({ text }) => text)].some(hasPicture);
    const signal = AbortSignal.timeout(DEADLINE_MS);
    const details = {
      model: null as string | null,
      requests: 0,
      inputTokens: 0,
      outputTokens: 0,
      topSimilarity: null as number | null,
      toolCalls: [] as UsedTool[],
    };

    async function askModel(model: AnswerModel, found: FoundPassage[]): Promise<Result> {
      const passages = shop ? [...found, writeCatalog(shop)] : [...found];
      const turns: Turn[] = writeTurns(history, message, passages);
      const abilities = { canCheckOrders: orders.available, canOrder: canOrder(shop), sentPicture };
      const rules = writeRules(businessName, abilities);
      const tools = getTools(abilities);
      details.model = model.name;

      for (let round = 1; round <= MAX_ROUNDS; round++) {
        details.requests += 1;
        const answer = await model.ask({ rules, turns, tools, signal });
        details.inputTokens += answer.inputTokens;
        details.outputTokens += answer.outputTokens;
        const [call] = answer.calls;
        // The model refused, or a safety filter stopped it. Asking again would not help.
        if (!call) break;

        const decision = decide(call, passages, question, round === MAX_ROUNDS);
        const problem = decision.type === 'reject' ? decision.problem : null;
        if (call.name !== 'submit_answer' || problem) {
          details.toolCalls.push({ name: call.name, input: call.input, problem });
        }
        if (decision.type === 'finish') return decision.result;
        if (problem) logger.info({ round, model: model.name, problem }, 'Answer rejected');
        const output = decision.type === 'continue' ? decision.output : { error: problem };
        turns.push(
          { role: 'calls', calls: answer.calls, native: answer.native },
          {
            role: 'results',
            results: answer.calls.map((other) => ({
              call: other,
              result: other === call ? output : { error: 'Call one tool at a time.' },
            })),
          },
        );
      }
      return handOver('not_supported', message);
    }

    try {
      const previous = history.findLast(({ role }) => role === 'customer')?.text;
      const found = await retryOnce(signal, () =>
        search(tenantId, maskPersonalData(message), previous && maskPersonalData(previous), signal),
      );
      details.topSimilarity = found[0]?.similarity ?? null;

      let waiting = models;
      for (let turn = 1; turn <= MAX_TURNS && waiting.length > 0; turn++) {
        if (turn > 1) await sleep(RETRY_AFTER_MS);
        const again: AnswerModel[] = [];
        for (const model of waiting) {
          try {
            return { ...(await askModel(model, found)), ...details };
          } catch (error) {
            if (!(error instanceof AiError)) throw error;
            logger.warn({ model: model.name, reason: error.message }, 'A model could not answer');
            if (canRetry(error, signal)) again.push(model);
          }
        }
        waiting = again;
      }
    } catch (error) {
      if (!(error instanceof AiError)) throw error;
      logger.warn({ reason: error.message }, 'The search could not run');
    }
    return { ...handOver('ai_unavailable', message), ...details };
  };
}

export type Agent = ReturnType<typeof createAgent>;

/** A person takes over. The form asks how the team can reach the customer. */
function handOver(reason: HandoverReason, message: string): Result {
  return {
    outcome: 'handover',
    text: handoverText(reason, languageOf(message)),
    sources: [],
    handoverReason: reason,
    form: 'ticket',
    formValue: reason === 'asked_for_human' ? null : message,
  };
}

/** The reply when no answer is left for today. No model is asked. */
export function createLimitReply(message: string): Reply {
  return {
    ...handOver('daily_limit', message),
    toolCalls: [],
    model: null,
    requests: 0,
    inputTokens: 0,
    outputTokens: 0,
    topSimilarity: null,
  };
}

function decide(
  call: ToolCall,
  passages: FoundPassage[],
  question: Question,
  isLastRound: boolean,
): Decision {
  const { message, orders, shop = null } = question;
  switch (call.name) {
    case 'submit_answer':
      return checkAnswer(call.input, passages, message, isLastRound);
    case 'hand_over': {
      const reason = handOverSchema.safeParse(call.input).data?.reason ?? 'not_in_documents';
      return { type: 'finish', result: handOver(reason, message) };
    }
    case 'open_ticket': {
      const summary = openTicketSchema.safeParse(call.input).data?.summary ?? message;
      return showForm('ticket', summary, message);
    }
    case 'check_order_status': {
      if (!orders.available) return reject('This tool does not exist.');
      const typed = checkOrderSchema.safeParse(call.input).data?.order_number;
      const number = typed ? toOrderNumber(typed) : null;
      const proven = orders.proven.filter((order) => !number || order.number === number);
      // The form is the same whether the order exists or not.
      if (proven.length === 0) return showForm('order', number, message);
      return { type: 'continue', output: { passages: addOrders(proven, passages) } };
    }
    case 'start_order':
      return startOrder(call.input, shop, message);
    default:
      return reject('This tool does not exist.');
  }
}

const writeCatalog = (shop: Shop): FoundPassage => ({
  id: 'catalog',
  document: 'Products',
  page: null,
  text: describeCatalog(shop),
  similarity: 0,
});

/** The form gets the products that the customer named. Every price comes from the shop. */
function startOrder(input: unknown, shop: Shop | null, message: string): Decision {
  if (!canOrder(shop)) return reject('This tool does not exist.');
  const { data } = startOrderSchema.safeParse(input);
  if (!data) return reject('The input does not match the description of the tool.');
  const items: { productId: string; quantity: number }[] = [];
  for (const { product: name, quantity } of data.items) {
    const product = shop.products.find((known) => known.name.toLowerCase() === name.toLowerCase());
    if (!product) {
      return reject(
        `${JSON.stringify(name)} is not a product. Use an exact name from the passage "Products", or an empty list when the customer named no product.`,
      );
    }
    if (!product.inStock) {
      return reject(`${JSON.stringify(name)} is sold out. Tell the customer with submit_answer.`);
    }
    items.push({ productId: product.id, quantity });
  }
  return showForm('purchase', JSON.stringify(items), message);
}

/** Makes the orders quotable like any other passage. */
function addOrders(orders: ProvenOrder[], passages: FoundPassage[]) {
  return orders.map(({ number, text }) => {
    const document = `Order ${number}`;
    let index = passages.findIndex((passage) => passage.id === number);
    if (index < 0) {
      index = passages.length;
      passages.push({ id: number, document, page: null, text, similarity: 0 });
    }
    return { id: passageId(index), document, text };
  });
}

function showForm(form: ChatForm, formValue: string | null, message: string): Decision {
  const texts = getTexts(languageOf(message));
  return {
    type: 'finish',
    result: {
      outcome: 'conversation',
      text: texts[`${form}_form`],
      sources: [],
      handoverReason: null,
      form,
      formValue,
    },
  };
}

function checkAnswer(
  answer: unknown,
  passages: FoundPassage[],
  message: string,
  isLastRound: boolean,
): Decision {
  const input = submitAnswerSchema.safeParse(answer);
  if (!input.success) return reject('The input does not match the description of the tool.');
  const { kind, text } = input.data;
  const finish = (outcome: 'answered' | 'conversation', sources: Source[]): Decision => ({
    type: 'finish',
    result: { outcome, text, sources, handoverReason: null, form: null, formValue: null },
  });

  if (INTERNAL_WORDS.test(text) && !passages.some((passage) => INTERNAL_WORDS.test(passage.text))) {
    return reject('Do not mention passages. When they do not contain the answer, call hand_over.');
  }
  // A right answer in the wrong script is still better than none.
  if (!isLastRound && isOtherScript(message, text)) {
    return reject('Reply in the language and script of the latest message of the customer.');
  }
  // The answer is still readable, so it counts when the model does not correct it.
  const stray = findStrayLetters(text, [message, ...passages.map((passage) => passage.text)]);
  if (!isLastRound && stray) {
    return reject(
      `${JSON.stringify(stray)} is from another script. Write the same reply again, with every word in the script of the customer.`,
    );
  }
  const claim = findUnprovenClaim(
    text,
    [message, ...passages.map((passage) => passage.text)],
    input.data.sources.map(({ quote }) => quote),
  );
  if (claim) {
    return reject(
      `${JSON.stringify(claim)} is not in the passages, and does not follow from the numbers in your quotes. Quote every number that you calculate with, or leave it out.`,
    );
  }
  if (kind === 'conversation') {
    if (HAS_NO_ANSWER.test(text)) {
      return reject('Do not say that something is unknown or not offered. Call hand_over.');
    }
    const holdsFacts = text.length > MAX_CONVERSATION_LENGTH || /\p{Nd}/u.test(text);
    if (holdsFacts) return reject('This reply contains facts. Use kind "facts" with sources.');
    return finish('conversation', []);
  }

  if (
    isUnprovenNo(
      text,
      input.data.sources.map(({ quote }) => quote),
    )
  ) {
    return reject('No quote says that the business does not have this. Call hand_over.');
  }
  const percent = findUnprovenPercent(
    text,
    input.data.sources.map(({ quote }) => quote),
    message,
  );
  if (percent) {
    return reject(
      `${JSON.stringify(percent)} is not in your quotes. Read the passage again and use its number.`,
    );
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
    const source = {
      document: passage.document,
      page: passage.page,
      quote: quote.replaceAll('\\n', '\n'),
    };
    const known = sources.some(
      (other) => other.quote === source.quote && other.document === source.document,
    );
    if (!known) sources.push(source);
  }
  return finish('answered', sources);
}

const reject = (problem: string): Decision => ({ type: 'reject', problem });

/** A limit does not end within a second, and then the service names a time to wait. */
const canRetry = (error: AiError, signal: AbortSignal) =>
  error.temporary && error.retryAfterMs === undefined && !signal.aborted;

/** A short failure should not reach the customer. */
async function retryOnce<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof AiError) || !canRetry(error, signal)) throw error;
    await sleep(RETRY_AFTER_MS);
    return work();
  }
}
