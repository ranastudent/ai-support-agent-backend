import type { Database } from '../db/client.js';
import { withTenant, type TenantTransaction } from '../db/tenant.js';
import type { Channel, ConversationStatus, Prisma } from '../generated/prisma/client.js';
import { createRateLimiter, enforceLimit } from '../http/rate-limit.js';
import { isSameContact } from '../lib/contact.js';
import { today } from '../lib/dates.js';
import type { LiveSession } from '../ai/live-speech.js';
import type { Picture } from '../ai/look.js';
import type { Recording } from '../ai/transcribe.js';
import { languageOf, type Language } from '../lib/language.js';
import type { Notify } from '../notifications/service.js';
import { describeOrder, toOrderNumber, writeOrderReply } from '../orders/describe.js';
import { canOrder, placeOrder, readCatalog } from '../shop/purchase.js';
import { shopProblem } from '../shop/problems.js';
import type { Purchase, Shop } from '../shop/schemas.js';
import { toReference } from '../tickets/service.js';
import type { Deliver } from './conversations.js';
import { createLimitReply, type Agent, type Question, type Reply } from './agent.js';
import { deleteOldPictures, readPicture, writePicture, type Look } from './pictures.js';
import { deleteOldVoice, readVoice } from './recordings.js';
import { toMessage, withDetails } from './messages.js';
import { isPaused } from './pause.js';
import { chatProblem } from './problems.js';
import type { Chat, ChatRating, MessageInfo, SentMessage, SentVoice } from './schemas.js';
import { getTexts } from './texts.js';
import type { ChatIdentity } from './tokens.js';
import type { Listen, OpenLive } from './voice.js';

/** Enough to follow a conversation, and a limit to what each answer costs. */
const HISTORY_LENGTH = 8;
const MAX_MESSAGES_SHOWN = 200;

/** What a customer sent together with the text of a message. */
type Attached = { voice?: Recording; picture?: Picture };

type Options = {
  database: Database;
  /** Null when no AI provider is set up. */
  agent: Agent | null;
  /** Null when no AI provider is set up. */
  listen: Listen | null;
  openLive?: OpenLive | null;
  /** Null when no AI provider is set up. */
  look?: Look | null;
  /** Answers per day for all businesses together. */
  dailyAnswerLimit: number;
  notify?: Notify;
  /** Sends the confirmation of an order to a customer in Telegram or Messenger. */
  deliver?: Deliver;
};

/** What a customer does in a chat, on any channel. */
export function createChatService({
  database,
  agent,
  listen,
  openLive,
  look,
  dailyAnswerLimit,
  notify = () => undefined,
  deliver = () => Promise.resolve(),
}: Options) {
  /** Conversations that wait for an answer. One server instance runs at a time. */
  const answering = new Set<string>();
  /** Stops someone from trying many contacts for one order, also from many addresses. */
  const orderAttempts = createRateLimiter({ limit: 10, windowMs: 60 * 60_000 });

  /** Saves the message first, so that it is not lost when the answer fails. */
  function saveQuestion(
    identity: ChatIdentity,
    channel: Channel,
    message: string,
    attached?: Attached,
  ): Promise<{ question: Question | null; saved: MessageInfo }> {
    const { tenantId, conversationId } = identity;
    return withTenant(database, tenantId, async (tx) => {
      const history = await tx.message.findMany({
        where: { conversationId },
        orderBy: { createdAt: 'desc' },
        take: HISTORY_LENGTH,
        select: { role: true, content: true },
      });
      const saved = await saveCustomerMessage(tx, identity, channel, message, attached);
      if (await waitsForPerson(tx, conversationId)) {
        await tx.conversation.update({
          where: { id: conversationId },
          data: { status: 'needs_human' },
        });
        return { question: null, saved };
      }
      const { name } = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId } });
      const proven = await tx.order.findMany({ where: { messages: { some: { conversationId } } } });
      const anyOrder = await tx.order.findFirst({ select: { id: true } });
      const question = {
        tenantId,
        businessName: name,
        message,
        history: history
          .reverse()
          .map(({ role, content }) =>
            role === 'team'
              ? { role: 'agent' as const, text: `(Written by a person of the team) ${content}` }
              : { role, text: content },
          ),
        orders: {
          available: anyOrder !== null,
          proven: proven.map((order) => ({ number: order.number, text: describeOrder(order) })),
        },
        shop: await readCatalog(tx),
      };
      return { question, saved };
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

  function saveReply(
    identity: ChatIdentity,
    reply: Reply,
    latencyMs: number,
  ): Promise<SentMessage> {
    const { text, sources, toolCalls, requests, ...details } = reply;
    const { tenantId, conversationId } = identity;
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
      // A person was faster than the model.
      if (await waitsForPerson(tx, conversationId)) return { status: 'open', message: null };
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

  /** One message at a time in each conversation. */
  async function takeTurn<T>({ conversationId }: ChatIdentity, work: () => Promise<T>): Promise<T> {
    if (answering.has(conversationId)) throw chatProblem('still_answering');
    answering.add(conversationId);
    try {
      return await work();
    } finally {
      answering.delete(conversationId);
    }
  }

  async function answer(
    identity: ChatIdentity,
    channel: Channel,
    text: string,
    attached?: Attached,
  ): Promise<SentVoice> {
    if (!agent) throw chatProblem('chat_unavailable');
    const startedAt = Date.now();
    const { question, saved } = await saveQuestion(identity, channel, text, attached);
    const { tenantId, conversationId } = identity;
    const tellOwner = (title: string) =>
      notify(tenantId, {
        title,
        text,
        path: `/dashboard/conversations/${conversationId}`,
        tag: conversationId,
      });
    if (!question) {
      tellOwner('A customer wrote to you');
      return { status: 'needs_human', message: null, question: saved };
    }
    // No transaction is open while the model thinks.
    const reply = (await claimAnswer(tenantId)) ? await agent(question) : createLimitReply(text);
    const sent = await saveReply(identity, reply, Date.now() - startedAt);
    if (sent.message?.outcome === 'handover') tellOwner('A customer needs a person');
    return { ...sent, question: saved };
  }

  return {
    /** Answers one message. The conversation is created with the first one. */
    async send(identity: ChatIdentity, channel: Channel, text: string): Promise<SentMessage> {
      const { status, message } = await takeTurn(identity, () => answer(identity, channel, text));
      return { status, message };
    },

    /** Lets the browser turn speech into text word by word. Nothing is saved. */
    openLiveVoice(language?: Language): Promise<LiveSession> {
      if (!openLive) throw chatProblem('voice_unavailable');
      return openLive(language);
    },

    /** Turns speech into text for the message box. Nothing is saved. */
    async transcribe(bytes: Buffer, language?: Language): Promise<string> {
      if (!listen) throw chatProblem('voice_unavailable');
      return (await listen(bytes, language)).text;
    },

    /** Saves a recording with its text, and answers the text like a typed message. */
    sendVoice(
      identity: ChatIdentity,
      channel: Channel,
      bytes: Buffer,
      language?: Language,
    ): Promise<SentVoice> {
      if (!listen) throw chatProblem('voice_unavailable');
      return takeTurn(identity, async () => {
        const { text, ...voice } = await listen(bytes, language);
        return answer(identity, channel, text, { voice });
      });
    },

    /** Saves a picture with a description of it, and answers both. */
    sendPicture(
      identity: ChatIdentity,
      channel: Channel,
      bytes: Buffer,
      caption: string,
    ): Promise<SentVoice> {
      if (!look) throw chatProblem('picture_unavailable');
      const { tenantId, conversationId } = identity;
      return takeTurn(identity, async () => {
        const scene = await withTenant(database, tenantId, async (tx) => ({
          language: caption ? languageOf(caption) : await readLanguage(tx, conversationId),
          products: (await readCatalog(tx))?.products.map(({ name }) => name) ?? [],
        }));
        const { text, ...picture } = await look(bytes, scene);
        return answer(identity, channel, writePicture(caption, text, scene.language), { picture });
      });
    },

    getPicture({ tenantId, conversationId }: ChatIdentity, messageId: string): Promise<Picture> {
      return withTenant(database, tenantId, (tx) => readPicture(tx, conversationId, messageId));
    },

    getVoice({ tenantId, conversationId }: ChatIdentity, messageId: string): Promise<Recording> {
      return withTenant(database, tenantId, (tx) => readVoice(tx, conversationId, messageId));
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

    /** What the customer can order. */
    async getShop({ tenantId }: ChatIdentity): Promise<Shop> {
      const shop = await withTenant(database, tenantId, readCatalog);
      if (!canOrder(shop)) throw shopProblem('orders_closed');
      return { ...shop, products: shop.products.filter(({ inStock }) => inStock) };
    },

    /** The name, the phone number and the address are saved only in the order. */
    async purchase(
      identity: ChatIdentity,
      channel: Channel,
      purchase: Purchase,
    ): Promise<SentMessage> {
      const { tenantId, conversationId } = identity;
      const { sent, order, conversation } = await withTenant(database, tenantId, async (tx) => {
        const texts = getTexts(await readLanguage(tx, conversationId));
        const order = await placeOrder(tx, tenantId, purchase);
        const { number, items, totalTaka } = order;
        await saveCustomerMessage(tx, identity, channel, texts.purchase(items));
        const sent = await saveAgentMessage(tx, identity, undefined, {
          content: texts.purchase_saved(number, items, totalTaka),
          outcome: 'answered',
          orderId: order.id,
        });
        const conversation = await tx.conversation.findUnique({ where: { id: conversationId } });
        return { sent, order, conversation };
      });
      notify(tenantId, {
        title: `New order ${order.number}`,
        text: `${order.items}. ${order.totalTaka} taka`,
        path: '/dashboard/orders',
        tag: order.id,
      });
      const { connectionId, externalUserId } = conversation ?? {};
      if (connectionId && externalUserId && sent.message) {
        // The order is saved, and the page of the customer already says so.
        await deliver(tenantId, connectionId, externalUserId, sent.message.text).catch(
          () => undefined,
        );
      }
      return sent;
    },

    /** Sends a request to the team. Its contact is saved only in the ticket. */
    async openTicket(
      identity: ChatIdentity,
      channel: Channel,
      { message, contact }: { message: string; contact: string },
    ): Promise<SentMessage> {
      const { tenantId, conversationId } = identity;
      const sent = await withTenant(database, tenantId, async (tx) => {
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
      notify(tenantId, {
        title: 'New ticket',
        text: message,
        path: '/dashboard/tickets',
        tag: conversationId,
      });
      return sent;
    },

    /** The customer can change the rating later. A comment stays until a new one comes. */
    async rate(
      { tenantId, conversationId }: ChatIdentity,
      { stars, comment }: ChatRating,
    ): Promise<void> {
      const { count } = await withTenant(database, tenantId, (tx) =>
        tx.conversation.updateMany({
          where: { id: conversationId },
          data: { rating: stars, ratingComment: comment, ratedAt: new Date() },
        }),
      );
      if (count === 0) throw chatProblem('conversation_not_found');
    },

    /** Deletes everything that the customer wrote. An order stays, because the shop delivers it. */
    async forget({ tenantId, conversationId }: ChatIdentity): Promise<void> {
      await withTenant(database, tenantId, (tx) =>
        tx.conversation.deleteMany({ where: { id: conversationId } }),
      );
    },

    /** What the customer sees. Empty before the first message. */
    getChat({ tenantId, conversationId }: ChatIdentity): Promise<Chat> {
      return withTenant(database, tenantId, async (tx) => {
        const conversation = await tx.conversation.findUnique({ where: { id: conversationId } });
        const messages = await tx.message.findMany({
          where: { conversationId },
          include: withDetails,
          orderBy: { createdAt: 'desc' },
          take: MAX_MESSAGES_SHOWN,
        });
        return {
          status: conversation?.status ?? 'open',
          agentPaused: isPaused(conversation),
          rating: conversation?.rating ?? null,
          messages: messages.reverse().map(toMessage),
        };
      });
    },
  };
}

export type ChatService = ReturnType<typeof createChatService>;

async function waitsForPerson(tx: TenantTransaction, conversationId: string): Promise<boolean> {
  return isPaused(await tx.conversation.findUnique({ where: { id: conversationId } }));
}

async function saveCustomerMessage(
  tx: TenantTransaction,
  { tenantId, conversationId }: ChatIdentity,
  channel: Channel,
  content: string,
  { voice, picture }: Attached = {},
): Promise<MessageInfo> {
  await tx.conversation.createMany({
    data: [{ id: conversationId, tenantId, channel }],
    skipDuplicates: true,
  });
  const message = await tx.message.create({
    data: { tenantId, conversationId, role: 'customer', content },
    include: withDetails,
  });
  if (voice) {
    const { mimeType, bytes } = voice;
    await tx.voiceRecording.create({
      data: { tenantId, messageId: message.id, mimeType, audio: new Uint8Array(bytes) },
      select: { messageId: true },
    });
    // Each new recording also removes the old ones, so no timer has to wake the database.
    await deleteOldVoice(tx);
  }
  if (picture) {
    const { mimeType, bytes } = picture;
    await tx.picture.create({
      data: { tenantId, messageId: message.id, mimeType, image: new Uint8Array(bytes) },
      select: { messageId: true },
    });
    await deleteOldPictures(tx);
  }
  await tx.conversation.update({
    where: { id: conversationId },
    data: { lastMessageAt: new Date() },
  });
  // A customer who writes again after the end opens the conversation again.
  await tx.conversation.updateMany({
    where: { id: conversationId, status: 'closed' },
    data: { status: 'open' },
  });
  return {
    ...toMessage(message),
    voice: voice !== undefined,
    picture: picture !== undefined,
  };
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
    include: withDetails,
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
