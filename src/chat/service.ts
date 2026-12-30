import type { Database } from '../db/client.js';
import { withTenant, type TenantTransaction } from '../db/tenant.js';
import type { Channel, ConversationStatus, Prisma } from '../generated/prisma/client.js';
import { createRateLimiter, enforceLimit } from '../http/rate-limit.js';
import { isSameContact } from '../lib/contact.js';
import { today } from '../lib/dates.js';
import { languageOf, type Language } from '../lib/language.js';
import { describeOrder, toOrderNumber, writeOrderReply } from '../orders/describe.js';
import { toReference } from '../tickets/service.js';
import { createLimitReply, type Agent, type Question, type Reply } from './agent.js';
import { toMessage, withSources } from './messages.js';
import { chatProblem } from './problems.js';
import type { Chat, SentMessage } from './schemas.js';
import { getTexts } from './texts.js';
import type { ChatIdentity } from './tokens.js';

/** Enough to follow a conversation, and a limit to what each answer costs. */
const HISTORY_LENGTH = 8;
const MAX_MESSAGES_SHOWN = 200;

type Options = {
  database: Database;
  /** Null when no AI provider is set up. */
  agent: Agent | null;
  /** Answers per day for all businesses together. */
  dailyAnswerLimit: number;
};

/** What a customer does in a chat, on any channel. */
export function createChatService({ database, agent, dailyAnswerLimit }: Options) {
  /** Conversations that wait for an answer. One server instance runs at a time. */
  const answering = new Set<string>();
  /** Stops someone from trying many contacts for one order, also from many addresses. */
  const orderAttempts = createRateLimiter({ limit: 10, windowMs: 60 * 60_000 });

  /** Saves the message first, so that it is not lost when the answer fails. */
  function saveQuestion(
    identity: ChatIdentity,
    channel: Channel,
    message: string,
  ): Promise<Question> {
    const { tenantId, conversationId } = identity;
    return withTenant(database, tenantId, async (tx) => {
      const history = await tx.message.findMany({
        where: { conversationId },
        orderBy: { createdAt: 'desc' },
        take: HISTORY_LENGTH,
        select: { role: true, content: true },
      });
      await saveCustomerMessage(tx, identity, channel, message);
      const { name } = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId } });
      const proven = await tx.order.findMany({ where: { messages: { some: { conversationId } } } });
      const anyOrder = await tx.order.findFirst({ select: { id: true } });
      return {
        tenantId,
        businessName: name,
        message,
        history: history.reverse().map(({ role, content }) => ({ role, text: content })),
        orders: {
          available: anyOrder !== null,
          proven: proven.map((order) => ({ number: order.number, text: describeOrder(order) })),
        },
      };
    });
  }

  /** Counts the answer first. Returns false when the business or the app has none left today. */
  async function claimAnswer(tenantId: string): Promise<boolean> {
    const [row] = await withTenant(
      database,
      tenantId,
      (tx) => tx.$queryRaw<[{ claimed: boolean }]>`
        SELECT claim_answer(${dailyAnswerLimit}::int) AS claimed`,
    );
    return row.claimed;
  }

  function saveReply(identity: ChatIdentity, reply: Reply, latencyMs: number) {
    const { text, sources, toolCalls, requests, ...details } = reply;
    const { tenantId } = identity;
    return withTenant(database, tenantId, async (tx) => {
      const { inputTokens, outputTokens } = details;
      await tx.usageDaily.updateMany({
        where: { date: today() },
        data: {
          aiRequests: { increment: requests },
          inputTokens: { increment: inputTokens },
          outputTokens: { increment: outputTokens },
        },
      });
      const status = reply.outcome === 'handover' ? 'needs_human' : undefined;
      return saveAgentMessage(tx, identity, status, {
        content: text,
        latencyMs,
        ...details,
        sources: {
          create: sources.map(({ document, page, quote }, position) => ({
            position,
            documentName: document,
            page,
            quotedText: quote,
          })),
        },
        toolCalls: {
          create: toolCalls.map(({ name, input, problem }, position) => ({
            position,
            name,
            input: input as Prisma.InputJsonValue,
            problem,
          })),
        },
      });
    });
  }

  return {
    /** Answers one message. The conversation is created with the first one. */
    async send(identity: ChatIdentity, channel: Channel, text: string): Promise<SentMessage> {
      if (!agent) throw chatProblem('chat_unavailable');
      const { conversationId } = identity;
      if (answering.has(conversationId)) throw chatProblem('still_answering');
      answering.add(conversationId);
      try {
        const startedAt = Date.now();
        const question = await saveQuestion(identity, channel, text);
        // No transaction is open while the model thinks.
        const reply = (await claimAnswer(identity.tenantId))
          ? await agent(question)
          : createLimitReply(text);
        return await saveReply(identity, reply, Date.now() - startedAt);
      } finally {
        answering.delete(conversationId);
      }
    },

    /**
     * Shows an order when the contact belongs to it. The answer is the same for a wrong number
     * and a wrong contact, so nobody learns which orders exist. No contact is saved.
     */
    async checkOrder(
      identity: ChatIdentity,
      channel: Channel,
      { orderNumber, contact }: { orderNumber: string; contact: string },
    ): Promise<SentMessage> {
      const { tenantId, conversationId } = identity;
      const number = toOrderNumber(orderNumber);
      enforceLimit(orderAttempts, `${tenantId}:${number}`);
      return withTenant(database, tenantId, async (tx) => {
        const order = await tx.order.findUnique({
          where: { tenantId_number: { tenantId, number } },
        });
        if (!order || !isSameContact(contact, order.email, order.phone)) {
          throw chatProblem('order_not_found');
        }
        const language = await readLanguage(tx, conversationId);
        const question = getTexts(language).order(order.number);
        await saveCustomerMessage(tx, identity, channel, question);
        return saveAgentMessage(tx, identity, undefined, {
          content: writeOrderReply(order, language),
          outcome: 'answered',
          orderId: order.id,
        });
      });
    },

    /** Sends a request to the team. Its contact is saved only in the ticket. */
    openTicket(
      identity: ChatIdentity,
      channel: Channel,
      { message, contact }: { message: string; contact: string },
    ): Promise<SentMessage> {
      const { tenantId, conversationId } = identity;
      return withTenant(database, tenantId, async (tx) => {
        await saveCustomerMessage(tx, identity, channel, message);
        const ticket = await tx.ticket.create({
          data: { tenantId, conversationId, message, contact },
        });
        const texts = getTexts(languageOf(message));
        return saveAgentMessage(tx, identity, 'needs_human', {
          content: texts.ticket_saved(toReference(ticket.id)),
          outcome: 'conversation',
        });
      });
    },

    /** What the customer sees. Empty before the first message. */
    getChat({ tenantId, conversationId }: ChatIdentity): Promise<Chat> {
      return withTenant(database, tenantId, async (tx) => {
        const conversation = await tx.conversation.findUnique({ where: { id: conversationId } });
        const messages = await tx.message.findMany({
          where: { conversationId },
          include: withSources,
          orderBy: { createdAt: 'desc' },
          take: MAX_MESSAGES_SHOWN,
        });
        return {
          status: conversation?.status ?? 'open',
          messages: messages.reverse().map(toMessage),
        };
      });
    },
  };
}

export type ChatService = ReturnType<typeof createChatService>;

async function saveCustomerMessage(
  tx: TenantTransaction,
  { tenantId, conversationId }: ChatIdentity,
  channel: Channel,
  content: string,
) {
  await tx.conversation.createMany({
    data: [{ id: conversationId, tenantId, channel }],
    skipDuplicates: true,
  });
  await tx.message.create({ data: { tenantId, conversationId, role: 'customer', content } });
  await tx.conversation.update({
    where: { id: conversationId },
    data: { lastMessageAt: new Date() },
  });
  // A customer who writes again after the end opens the conversation again.
  await tx.conversation.updateMany({
    where: { id: conversationId, status: 'closed' },
    data: { status: 'open' },
  });
}

type NewMessage = Omit<
  Prisma.MessageUncheckedCreateInput,
  'tenantId' | 'conversationId' | 'role' | 'createdAt'
>;

async function saveAgentMessage(
  tx: TenantTransaction,
  { tenantId, conversationId }: ChatIdentity,
  newStatus: ConversationStatus | undefined,
  data: NewMessage,
): Promise<SentMessage> {
  const message = await tx.message.create({
    data: { ...data, tenantId, conversationId, role: 'agent' },
    include: withSources,
  });
  const { status } = await tx.conversation.update({
    where: { id: conversationId },
    data: { lastMessageAt: message.createdAt, status: newStatus },
  });
  return { status, message: toMessage(message) };
}

/** A form has no language, so the last message of the customer decides. */
async function readLanguage(tx: TenantTransaction, conversationId: string): Promise<Language> {
  const last = await tx.message.findFirst({
    where: { conversationId, role: 'customer' },
    orderBy: { createdAt: 'desc' },
  });
  return languageOf(last?.content ?? '');
}
