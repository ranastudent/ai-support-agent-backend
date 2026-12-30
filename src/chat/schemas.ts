import { z } from 'zod';
import { widgetLookSchema } from '../widget/schemas.js';

export const startChatSchema = z.object({
  key: z.string().max(100),
  /** The website that shows the widget, as the browser reports it. */
  website: z.string().max(300).optional(),
  timeZone: z.string().max(100),
});

export const chatStartedSchema = z.object({
  token: z.string(),
  expiresInSeconds: z.number().int(),
  businessName: z.string(),
  ...widgetLookSchema.shape,
});

export const sendMessageSchema = z.object({
  text: z
    .string({ error: 'Write a message first.' })
    // Postgres cannot store the NUL character.
    .transform((text) => text.replaceAll('\0', '').trim())
    .pipe(
      z
        .string()
        .min(1, 'Write a message first.')
        .max(1000, 'A message can have 1000 characters at most.'),
    ),
});

const status = z.enum(['open', 'needs_human', 'closed']);

export const messageSchema = z.object({
  id: z.uuid(),
  role: z.enum(['customer', 'agent']),
  text: z.string(),
  outcome: z.enum(['answered', 'conversation', 'handover']).nullable(),
  sources: z.array(
    z.object({ document: z.string(), page: z.number().int().nullable(), quote: z.string() }),
  ),
  createdAt: z.iso.datetime(),
});

export const chatSchema = z.object({ status, messages: z.array(messageSchema) });

export const sentMessageSchema = z.object({ status, message: messageSchema });

export const conversationSchema = z.object({
  id: z.uuid(),
  channel: z.enum(['web', 'telegram', 'messenger']),
  status,
  lastMessageAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
});

export const conversationListSchema = z.object({
  conversations: z.array(
    conversationSchema.extend({ preview: z.string().describe('The start of the last message') }),
  ),
  needsHuman: z.number().int().describe('How many conversations wait for a person'),
  hasMore: z.boolean(),
});

export const conversationDetailSchema = conversationSchema.extend({
  messages: z.array(
    messageSchema.extend({
      handoverReason: z
        .enum(['not_in_documents', 'asked_for_human', 'not_supported', 'ai_unavailable'])
        .nullable(),
    }),
  ),
});

export const listConversationsSchema = z.object({
  status: status.optional(),
  /** The `lastMessageAt` of the last conversation that is already shown. */
  before: z.iso.datetime().optional(),
});

/** Only the agent marks a conversation as `needs_human`. */
export const changeConversationSchema = z.object({ status: z.enum(['open', 'closed']) });

export type MessageInfo = z.output<typeof messageSchema>;
export type Chat = z.output<typeof chatSchema>;
export type ConversationList = z.output<typeof conversationListSchema>;
export type ConversationDetail = z.output<typeof conversationDetailSchema>;
