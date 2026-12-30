import type { Database } from '../db/client.js';
import { withTenant } from '../db/tenant.js';
import type {
  Channel,
  Conversation,
  ConversationStatus,
  Message,
  MessageSource,
} from '../generated/prisma/client.js';
import type { Agent, Reply } from './agent.js';
import { chatProblem } from './problems.js';
import type { Chat, ConversationDetail, ConversationList, MessageInfo } from './schemas.js';
import type { ChatIdentity } from './tokens.js';

const PAGE_SIZE = 30;
const PREVIEW_LENGTH = 140;
/** Enough to follow a conversation, and a limit to what each answer costs. */
const HISTORY_LENGTH = 8;
const MAX_MESSAGES_SHOWN = 200;

type FullMessage = Message & { sources: MessageSource[] };

const withSources = { sources: { orderBy: { position: 'asc' } } } as const;

/** `agent` is null when no AI provider is set up. */
export function createChatService(database: Database, agent: Agent | null) {
  /** Conversations that wait for an answer. One server instance runs at a time. */
  const answering = new Set<string>();

  /** Saves the message first, so that it is not lost when the answer fails. */
  function saveQuestion(
    { tenantId, conversationId }: ChatIdentity,
    channel: Channel,
    text: string,
  ) {
    return withTenant(database, tenantId, async (tx) => {
      await tx.conversation.createMany({
        data: [{ id: conversationId, tenantId, channel }],
        skipDuplicates: true,
      });
      const history = await tx.message.findMany({
        where: { conversationId },
        orderBy: { createdAt: 'desc' },
        take: HISTORY_LENGTH,
        select: { role: true, content: true },
      });
      await tx.message.create({
        data: { tenantId, conversationId, role: 'customer', content: text },
      });
      await tx.conversation.update({
        where: { id: conversationId },
        data: { lastMessageAt: new Date() },
      });
      // A customer who writes again after the end opens the conversation again.
      await tx.conversation.updateMany({
        where: { id: conversationId, status: 'closed' },
        data: { status: 'open' },
      });
      const { name } = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId } });
      return {
        businessName: name,
        history: history.reverse().map(({ role, content }) => ({ role, text: content })),
      };
    });
  }

  function saveReply({ tenantId, conversationId }: ChatIdentity, reply: Reply, latencyMs: number) {
    const { text, sources, ...details } = reply;
    return withTenant(database, tenantId, async (tx) => {
      const message = await tx.message.create({
        data: {
          tenantId,
          conversationId,
          role: 'agent',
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
        },
        include: withSources,
      });
      const handover = reply.outcome === 'handover';
      const { status } = await tx.conversation.update({
        where: { id: conversationId },
        data: { lastMessageAt: message.createdAt, ...(handover && { status: 'needs_human' }) },
      });
      return { status, message: toMessage(message) };
    });
  }

  return {
    /** Answers one message. The conversation is created with the first one. */
    async send(
      identity: ChatIdentity,
      channel: Channel,
      text: string,
    ): Promise<{ status: ConversationStatus; message: MessageInfo }> {
      if (!agent) throw chatProblem('chat_unavailable');
      const { tenantId, conversationId } = identity;
      if (answering.has(conversationId)) throw chatProblem('still_answering');
      answering.add(conversationId);
      try {
        const startedAt = Date.now();
        const { businessName, history } = await saveQuestion(identity, channel, text);
        // No transaction is open while the model thinks.
        const reply = await agent({ tenantId, businessName, message: text, history });
        return await saveReply(identity, reply, Date.now() - startedAt);
      } finally {
        answering.delete(conversationId);
      }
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

    list(
      tenantId: string,
      { status, before }: { status?: ConversationStatus; before?: string },
    ): Promise<ConversationList> {
      return withTenant(database, tenantId, async (tx) => {
        const rows = await tx.conversation.findMany({
          where: { status, lastMessageAt: before ? { lt: new Date(before) } : undefined },
          orderBy: { lastMessageAt: 'desc' },
          take: PAGE_SIZE + 1,
          include: { messages: { orderBy: { createdAt: 'desc' }, take: 1 } },
        });
        return {
          conversations: rows.slice(0, PAGE_SIZE).map(({ messages, ...conversation }) => ({
            ...toConversation(conversation),
            preview: [...(messages[0]?.content ?? '')].slice(0, PREVIEW_LENGTH).join(''),
          })),
          needsHuman: await tx.conversation.count({ where: { status: 'needs_human' } }),
          hasMore: rows.length > PAGE_SIZE,
        };
      });
    },

    getConversation(tenantId: string, id: string): Promise<ConversationDetail> {
      return withTenant(database, tenantId, async (tx) => {
        const conversation = await tx.conversation.findUnique({ where: { id } });
        if (!conversation) throw chatProblem('conversation_not_found');
        const messages = await tx.message.findMany({
          where: { conversationId: id },
          include: withSources,
          orderBy: { createdAt: 'desc' },
          take: MAX_MESSAGES_SHOWN,
        });
        return {
          ...toConversation(conversation),
          messages: messages.reverse().map((message) => ({
            ...toMessage(message),
            handoverReason: message.handoverReason,
          })),
        };
      });
    },

    async changeStatus(tenantId: string, id: string, status: 'open' | 'closed'): Promise<void> {
      const { count } = await withTenant(database, tenantId, (tx) =>
        tx.conversation.updateMany({ where: { id }, data: { status } }),
      );
      if (count === 0) throw chatProblem('conversation_not_found');
    },
  };
}

export type ChatService = ReturnType<typeof createChatService>;

function toConversation({ id, channel, status, lastMessageAt, createdAt }: Conversation) {
  return {
    id,
    channel,
    status,
    lastMessageAt: lastMessageAt.toISOString(),
    createdAt: createdAt.toISOString(),
  };
}

function toMessage({ id, role, content, outcome, sources, createdAt }: FullMessage): MessageInfo {
  return {
    id,
    role,
    text: content,
    outcome,
    sources: sources.map(({ documentName, page, quotedText }) => ({
      document: documentName,
      page,
      quote: quotedText,
    })),
    createdAt: createdAt.toISOString(),
  };
}
