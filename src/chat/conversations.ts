import type { Recording } from '../ai/transcribe.js';
import type { Database } from '../db/client.js';
import { withTenant } from '../db/tenant.js';
import type { Conversation, ConversationStatus } from '../generated/prisma/client.js';
import { toMessage, withDetails } from './messages.js';
import { isPaused, pauseEnd } from './pause.js';
import { chatProblem } from './problems.js';
import { readPicture } from './pictures.js';
import { readVoice } from './recordings.js';
import type {
  ConversationChange,
  ConversationDetail,
  ConversationList,
  MessageInfo,
} from './schemas.js';

const PAGE_SIZE = 30;
const PREVIEW_LENGTH = 140;
const MAX_MESSAGES_SHOWN = 200;

/** Sends a text to a customer in Telegram or Messenger. Throws when it cannot be delivered. */
export type Deliver = (
  tenantId: string,
  connectionId: string,
  userId: string,
  text: string,
) => Promise<void>;

/** What the owner does with conversations. Customers use the chat service. */
export function createConversationService(database: Database, deliver: Deliver) {
  return {
    list(
      tenantId: string,
      { status, before }: { status?: ConversationStatus; before?: string },
    ): Promise<ConversationList> {
      return withTenant(database, tenantId, async (tx) => {
        const rows = await tx.conversation.findMany({
          // In Telegram, a conversation starts before the customer has written anything.
          where: {
            status,
            lastMessageAt: before ? { lt: new Date(before) } : undefined,
            messages: { some: {} },
          },
          orderBy: { lastMessageAt: 'desc' },
          take: PAGE_SIZE + 1,
          include: {
            messages: { where: { role: 'customer' }, orderBy: { createdAt: 'desc' }, take: 1 },
          },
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
          include: { ...withDetails, toolCalls: { orderBy: { position: 'asc' } } },
          orderBy: { createdAt: 'desc' },
          take: MAX_MESSAGES_SHOWN,
        });
        return {
          ...toConversation(conversation),
          messages: messages.reverse().map((message) => ({
            ...toMessage(message),
            handoverReason: message.handoverReason,
            model: message.model,
            latencyMs: message.latencyMs,
            inputTokens: message.inputTokens,
            outputTokens: message.outputTokens,
            tools: message.toolCalls.map(({ name, problem }) => ({ name, problem })),
          })),
        };
      });
    },

    getPicture(tenantId: string, id: string, messageId: string): Promise<Recording> {
      return withTenant(database, tenantId, (tx) => readPicture(tx, id, messageId));
    },

    getVoice(tenantId: string, id: string, messageId: string): Promise<Recording> {
      return withTenant(database, tenantId, (tx) => readVoice(tx, id, messageId));
    },

    /** Writes to the customer as a person. The agent is quiet from then on. */
    async reply(tenantId: string, id: string, text: string): Promise<MessageInfo> {
      const conversation = await withTenant(database, tenantId, (tx) =>
        tx.conversation.findUnique({ where: { id } }),
      );
      if (!conversation) throw chatProblem('conversation_not_found');
      const { channel, connectionId, externalUserId } = conversation;
      if (channel !== 'web') {
        if (!connectionId || !externalUserId) throw chatProblem('channel_disconnected');
        // First, so that the dashboard never shows a message that did not arrive.
        await deliver(tenantId, connectionId, externalUserId, text);
      }
      return withTenant(database, tenantId, async (tx) => {
        const message = await tx.message.create({
          data: { tenantId, conversationId: id, role: 'team', content: text },
          include: withDetails,
        });
        await tx.conversation.update({
          where: { id },
          data: {
            status: 'open',
            agentPausedUntil: pauseEnd(),
            lastMessageAt: message.createdAt,
          },
        });
        return toMessage(message);
      });
    },

    /** With its messages, files and tickets. An order from the chat stays, because it is a sale. */
    async remove(tenantId: string, id: string): Promise<void> {
      const { count } = await withTenant(database, tenantId, (tx) =>
        tx.conversation.deleteMany({ where: { id } }),
      );
      if (count === 0) throw chatProblem('conversation_not_found');
    },

    async change(tenantId: string, id: string, change: ConversationChange): Promise<void> {
      const { status, agentPaused } = change;
      // After the end of a conversation, the agent answers the next question.
      const paused = status === 'closed' ? false : agentPaused;
      const agentPausedUntil = paused === undefined ? undefined : paused ? pauseEnd() : null;
      const { count } = await withTenant(database, tenantId, (tx) =>
        tx.conversation.updateMany({ where: { id }, data: { status, agentPausedUntil } }),
      );
      if (count === 0) throw chatProblem('conversation_not_found');
    },
  };
}

export type ConversationService = ReturnType<typeof createConversationService>;

function toConversation(conversation: Conversation) {
  const { id, channel, status, rating, ratingComment, lastMessageAt, createdAt } = conversation;
  return {
    id,
    channel,
    status,
    agentPaused: isPaused(conversation),
    rating,
    ratingComment,
    lastMessageAt: lastMessageAt.toISOString(),
    createdAt: createdAt.toISOString(),
  };
}
