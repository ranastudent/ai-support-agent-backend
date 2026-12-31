import { z } from 'zod';
import { readContact } from '../lib/contact.js';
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

/** Text that a customer types. Postgres cannot store the NUL character. */
const typedText = (max: number, empty: string) =>
  z
    .string({ error: empty })
    .transform((text) => text.replaceAll('\0', '').trim())
    .pipe(z.string().min(1, empty).max(max, `Use ${max} characters at most.`));

export const sendMessageSchema = z.object({ text: typedText(1000, 'Write a message first.') });

const contact = typedText(200, 'Enter your email or phone number.').refine(
  (text) => readContact(text) !== null,
  'Enter a full email or phone number.',
);

export const checkOrderFormSchema = z.object({
  orderNumber: typedText(40, 'Enter the order number.'),
  contact,
});

export const ticketFormSchema = z.object({
  message: typedText(1000, 'Write what you need.'),
  contact,
});

export const rateChatSchema = z.object({
  stars: z.int('Choose 1 to 5 stars.').min(1).max(5),
  comment: z
    .string()
    .max(500, 'Use 500 characters at most.')
    .transform((text) => text.replaceAll('\0', '').trim() || undefined)
    .optional(),
});

const status = z.enum(['open', 'needs_human', 'closed']);
const rating = z.number().int().nullable().describe('From 1 to 5 stars, given by the customer');

export const messageSchema = z.object({
  id: z.uuid(),
  role: z.enum(['customer', 'agent', 'team']).describe('`team` is a person of the business'),
  text: z.string(),
  outcome: z.enum(['answered', 'conversation', 'handover']).nullable(),
  form: z
    .object({
      type: z.enum(['order', 'ticket', 'purchase']),
      value: z
        .string()
        .nullable()
        .describe(
          'An order number, a message to the team, or a JSON list of `{ productId, quantity }`',
        ),
    })
    .nullable()
    .describe('A form to show below the message'),
  sources: z.array(
    z.object({ document: z.string(), page: z.number().int().nullable(), quote: z.string() }),
  ),
  voice: z.boolean().describe('The customer spoke this message, and the recording can be played'),
  picture: z
    .boolean()
    .describe('The customer sent a picture. The text ends with what it shows, in brackets.'),
  createdAt: z.iso.datetime(),
});

export const chatSchema = z.object({
  status,
  agentPaused: z.boolean().describe('A person has taken over, so the agent does not answer'),
  rating,
  messages: z.array(messageSchema),
});

export const sentMessageSchema = z.object({
  status,
  message: messageSchema.nullable().describe('Null when a person will answer'),
});

/** What the customer chose above the recorder. Without it, the model decides. */
export const voiceQuerySchema = z.object({ language: z.enum(['bn', 'en']).optional() });

export const transcriptSchema = z.object({ text: z.string() });

export const liveVoiceSchema = z.object({
  url: z.string().describe('A WebSocket with a key that works once'),
  setup: z.record(z.string(), z.unknown()).describe('The first message to send'),
});

export const pictureCaptionSchema = z
  .string()
  .max(300, 'Use 300 characters at most.')
  .transform((text) => text.replaceAll('\0', '').trim());

export const sentVoiceSchema = sentMessageSchema.extend({
  question: messageSchema.describe('What the customer said or showed, as text'),
});

export const conversationSchema = z.object({
  id: z.uuid(),
  channel: z.enum(['web', 'telegram', 'messenger']),
  status,
  agentPaused: z.boolean().describe('A person has taken over, so the agent does not answer'),
  rating,
  ratingComment: z.string().nullable(),
  lastMessageAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
});

export const conversationListSchema = z.object({
  conversations: z.array(
    conversationSchema.extend({
      preview: z.string().describe('The start of the last message of the customer'),
    }),
  ),
  needsHuman: z.number().int().describe('How many conversations wait for a person'),
  hasMore: z.boolean(),
});

export const conversationDetailSchema = conversationSchema.extend({
  messages: z.array(
    messageSchema.extend({
      handoverReason: z
        .enum([
          'not_in_documents',
          'asked_for_human',
          'not_supported',
          'ai_unavailable',
          'daily_limit',
        ])
        .nullable(),
      model: z.string().nullable(),
      latencyMs: z.number().int().nullable(),
      inputTokens: z.number().int().nullable(),
      outputTokens: z.number().int().nullable(),
      tools: z
        .array(z.object({ name: z.string(), problem: z.string().nullable() }))
        .describe('Tools the model used, and answers that the checks refused'),
    }),
  ),
});

export const listConversationsSchema = z.object({
  status: status.optional(),
  /** The `lastMessageAt` of the last conversation that is already shown. */
  before: z.iso.datetime().optional(),
});

/** Only the server marks a conversation as `needs_human`. */
export const changeConversationSchema = z
  .object({ status: z.enum(['open', 'closed']), agentPaused: z.boolean() })
  .partial()
  .refine((change) => Object.keys(change).length > 0, 'Nothing to change.');

export type MessageInfo = z.output<typeof messageSchema>;
export type SentMessage = z.output<typeof sentMessageSchema>;
export type SentVoice = z.output<typeof sentVoiceSchema>;
export type ConversationChange = z.output<typeof changeConversationSchema>;
export type ChatRating = z.output<typeof rateChatSchema>;
export type Chat = z.output<typeof chatSchema>;
export type ConversationList = z.output<typeof conversationListSchema>;
export type ConversationDetail = z.output<typeof conversationDetailSchema>;
